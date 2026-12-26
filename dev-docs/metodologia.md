# Metodología de desarrollo de Rorqual

| Campo           | Valor                                                                                                                                                                                                                                                               |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Estado          | **Vigente.** Manual operativo del trabajo posterior a 0.1.0.                                                                                                                                                                                                        |
| Vigente desde   | 0.1.0; revisada el 2026-12-17: se retiran frentes y cortes, la deuda pasa a [`deuda.md`](deuda.md) y no hay cadencia fija.                                                                                                                                          |
| Ámbito          | Cómo se registra, implementa, verifica, documenta y publica el trabajo.                                                                                                                                                                                             |
| Base            | [`metodologia-historica.md`](metodologia-historica.md): el diagnóstico de las seis épocas y de la deriva observada.                                                                                                                                                 |
| Documentos      | [`decisiones.md`](decisiones.md) (texto de las decisiones), [`deuda.md`](deuda.md) (registro único de deuda), [`development-log.md`](development-log.md) (log), [`README.md`](README.md), [`distribucion.md`](distribucion.md), [`smoke-tests.md`](smoke-tests.md). |
| Última revisión | 2026-12-25.                                                                                                                                                                                                                                                         |

---

## 1. Principios

1. **Una entrega, una puerta.** Un cambio se cierra cuando la comprobación que lo acepta pasa, no
   por cansancio ni por porcentaje de avance.
2. **La decisión se registra; el código la demuestra.** Una decisión sin validación es una
   propuesta, no un hecho.
3. **La compatibilidad es parte del producto.** Desde 0.1.0 hay usuarios, datos y paquetes que no se
   pueden descartar en silencio.
4. **La deuda tiene dueño, severidad y salida.** Sin esas tres cosas no es deuda: es una idea.
5. **Un solo número, un solo sitio.** Cada recuento, versión o formato tiene una fuente canónica y
   los demás documentos la citan, no la copian.
6. **La historia no se reescribe; el presente no se disfraza.** Lo archivado se marca; lo retirado
   se explica; lo vigente se declara.
7. **El método describe la práctica.** Se revisa cuando deja de describirla; los cambios de método
   se anotan en este documento y en [`development-log.md`](development-log.md), no son `D` ni van al
   `CHANGELOG`.

---

## 2. Unidades

| Unidad               | Qué es                                                                  | Artefacto                                                       | Vida                               |
| -------------------- | ----------------------------------------------------------------------- | --------------------------------------------------------------- | ---------------------------------- |
| **Decisión**         | Elección de comportamiento o contrato, con alternativas y consecuencias | Entrada `D` en [`decisiones.md`](decisiones.md)                 | Hasta que se retira o se reemplaza |
| **Deuda**            | Hueco conocido, con severidad, dueño y condición de cierre              | Entrada `P` en [`deuda.md`](deuda.md)                           | Hasta que se cierra o se descarta  |
| **Nota o propuesta** | Diseño no comprometido, con preguntas abiertas                          | Archivo en `dev-docs/mejoras/` o nota de diseño                 | Hasta que se adopta o se archiva   |
| **Cambio**           | Trabajo entregado: código, documentación o ambos                        | Sección en [`development-log.md`](development-log.md)           | Permanente como historia           |
| **Release**          | Versión publicada                                                       | `CHANGELOG.md` y [`../docs/versiones.md`](../docs/versiones.md) | Permanente como historia           |

No se crean nuevas `M`, etapas, fases, frentes ni cortes. Lo existente queda en el registro
histórico ([`archive/`](archive/) y [`metodologia-historica.md`](metodologia-historica.md)).

Un cambio no necesita ficha propia: su registro es la sección del log, y su decisión vive en
`decisiones.md`. Las propuestas de capacidad o de contrato que todavía no se implementan sí viven en
`dev-docs/mejoras/`, con sus preguntas abiertas.

---

## 3. El ciclo de un cambio

### 3.1 Preparación

- **Propuesta escrita.** Una capacidad o un contrato nuevo se discute en una nota de `mejoras/` o en
  el documento de diseño del área. La nota dice el problema, lo que queda fuera, la comprobación de
  aceptación, el impacto en compatibilidad y el plan de verificación. Las correcciones pequeñas no
  necesitan nota previa.
- **Decisión.** Si el cambio altera comportamiento, contrato o compatibilidad, se registra su `D` en
  [`decisiones.md`](decisiones.md). Puede quedar `aceptada` antes del código y `cerrada` después de
  la verificación.
- **Deuda.** Si el cambio abre un hueco que no se cierra, se registra en [`deuda.md`](deuda.md) con
  severidad, dueño y condición de cierre.

### 3.2 Implementación

- **Commits por asunto.** El mensaje cita la `D`, la `P` o el tema: `D321: ...`, `P62: ...`.
- **Prueba primero cuando hay defecto.** La prueba que describe el bug nace en rojo. Si no se puede
  reproducir, no hay arreglo: hay una hipótesis.
- **Guarda de alcance.** Si la comprobación exige algo que no estaba en la propuesta, se abre otra
  nota o se recorta el alcance; no se amplía en silencio.
- **Rama corta si dura más de dos días.** Se rebasa sobre la base y se integra solo con la
  verificación cumplida. Para cambios de un día, commits directos con el mismo criterio.

### 3.3 Revisión proporcional al riesgo

No todos los cambios necesitan auditoría adversarial. La revisión se escala:

| Riesgo    | Cuándo                                                                                | Qué exige                                                                             |
| --------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| **Bajo**  | Documentación; UI presentacional o refactor sin contrato                              | Documentación: autorevisión de enlaces y claridad (sin `verify`). Código: + `verify`. |
| **Medio** | Capacidad nueva, tool nueva, cambio de prompt o de formato aditivo                    | Autorevisión + pruebas de contrato + smoke del camino real.                           |
| **Alto**  | `fs`, `shell`, `web`, `approval`, credenciales, formato de sesión/perfil, API pública | Todo lo anterior + sonda adversarial + revisión de compatibilidad.                    |

La sonda adversarial es un guion reproducible que intenta romper la garantía desde fuera del camino
feliz. Se ejecuta contra el harness real, se documenta en la entrada del log y se elimina al cerrar.
No se guarda como código de producto.

### 3.4 Definición de terminado (Done)

Un cambio se cierra solo si:

- [ ] La comprobación de aceptación se cumplió y la evidencia está en la entrada del log.
- [ ] Si toca código o configuración de paquetes, `deno task verify` sale en 0, con el código de
      salida real (los cambios puramente documentales se verifican revisando enlaces y claridad, sin
      correr `check` ni `verify`).
- [ ] Las pruebas nuevas cubren el comportamiento y la regresión.
- [ ] La compatibilidad está declarada y, si es rupturista, tiene migración y aviso.
- [ ] `decisiones.md` escribe la decisión.
- [ ] `deuda.md` refleja la deuda que se abre o se cierra.
- [ ] La documentación viva (`docs/`, `dev-docs/`) está actualizada.
- [ ] La entrada de trabajo está en [`development-log.md`](development-log.md).

`CHANGELOG.md` no se actualiza en cada cambio o commit: se compila al preparar una release (cambio
de versión, §9.3) a partir de [`development-log.md`](development-log.md).

### 3.5 Aborto o reencuadre

Un cambio se puede abandonar. Lo que no se puede es cerrarlo a medias y llamarlo terminado.

- **Reencuadre:** la comprobación no se alcanza con el alcance actual; se cierra el intento como
  abortado, se registra por qué y se abre una propuesta más pequeña.
- **Aborto:** el problema desapareció o la solución cambió de dirección; se documenta y se libera la
  deuda que hubiera abierto.
- **Parqueo:** falta una dependencia externa; se registra la condición de salida y se libera el
  trabajo en curso.

---

## 4. Decisiones

### 4.1 Formato

Toda decisión cabe en media página:

```markdown
**D311 · Título.** (estado)

**Contexto.** Qué falla, qué se intentó y qué evidencia hay. **Alternativas.** Las opciones reales,
con su coste. **Decisión.** Qué se hace. **Consecuencias.** Qué se gana, qué se pierde y qué se
asume. **Verificación.** Cómo se demuestra. **Compatibilidad.** Ninguna, aditiva o rupturista con
migración.
```

Los detalles de implementación no van en la decisión: van en la entrada del log. La decisión dice
**qué** y **por qué**; el log dice **cómo** y **cuándo**.

### 4.2 Estados

| Estado         | Significado                                 | Cuándo se usa                |
| -------------- | ------------------------------------------- | ---------------------------- |
| `propuesta`    | Diseño sin aceptar                          | Nota en preparación          |
| `aceptada`     | Aprobada, sin código                        | Antes de implementar         |
| `implementada` | Código existe, falta cerrar la verificación | Durante la implementación    |
| `cerrada`      | Implementada y probada                      | Cierre del cambio            |
| `deprecada`    | Sigue funcionando, con aviso de retirada    | Cambio de superficie pública |
| `reemplazada`  | Otra `D` la sustituye; se conserva el id    | Evolución de una decisión    |
| `retirada`     | Ya no existe; se conserva como historia     | Retiro de una capacidad      |

`deprecada` y `retirada` no son sinónimos: la primera avisa, la segunda ya no está.

### 4.3 Reglas

- **Numeración global y estable.** Se continúa desde el último número usado en `decisiones.md`; no
  se reutiliza un número. Si hay colisión, se reenumera y se deja nota visible, como se hizo con
  D233–D242 → D265.
- **Una decisión por cambio de comportamiento o contrato.** Un refactor puro no lleva `D`; si cambia
  una garantía, sí.
- **Un cambio con más de cinco decisiones se revisa para partirlo.**
- **No se cierra una `D` sin verificación.** La decisión puede quedar `aceptada` antes del código,
  pero no `cerrada`.
- **Los cambios de documentación y método no son `D`.** Se registran en el documento y en
  [`development-log.md`](development-log.md); no consumen un identificador ni van al `CHANGELOG`.
  `D` se reserva para comportamiento, contrato, compatibilidad o arquitectura del producto.

### 4.4 Índice

`dev-docs/decisiones.md` contiene el texto completo de todas las `D`, ordenado por etapa e
identificador. [`development-log.md`](development-log.md) solo las menciona.

---

## 5. Deuda

### 5.1 Registro

La deuda vive en [`deuda.md`](deuda.md), registro único de las `P` abiertas y cerradas. Las notas de
diseño conservan el contexto y enlazan al registro; no duplican severidad, dueño ni estado.

La ficha de una deuda es una fila de la tabla con `P`, título, severidad, dueño, release objetivo,
condición de cierre y la nota donde nace. La condición de cierre es una comprobación concreta, no
una intención. Al verificarla, la fila se mueve a la tabla de cerradas con su evidencia.

### 5.2 Severidad

| Nivel  | Criterio                                                     | Compromiso                                            |
| ------ | ------------------------------------------------------------ | ----------------------------------------------------- |
| **S1** | Pérdida de datos, seguridad, corrupción o bloqueo de release | Cero abiertas al publicar; parche en 48 h si aparece. |
| **S2** | Hueco importante con workaround, o deuda de compatibilidad   | Cerrar o rebajar antes del siguiente `0.MINOR`.       |
| **S3** | Mejora conocida sin urgencia                                 | Revisar en el triage trimestral.                      |
| **S4** | Idea sin compromiso                                          | Se puede descartar sin ceremonia.                     |

### 5.3 Presupuesto

- Cada release cierra al menos tantas `S1`/`S2` como abre.
- Un cambio no puede abrir una `S1` nueva sin una fecha de cierre o una entrega dedicada.
- El presupuesto se revisa en la retrospectiva; si no se cumple, se recorta alcance, no se sube el
  límite.

---

## 6. Verificación

### 6.1 Niveles

| Nivel           | Qué responde                                          | Cuándo                                      |
| --------------- | ----------------------------------------------------- | ------------------------------------------- |
| **Unidad**      | ¿La pieza hace lo que dice?                           | Cada cambio                                 |
| **Contrato**    | ¿La superficie pública se cumple en Deno, Node y Bun? | Cada cambio de contrato                     |
| **Integración** | ¿Las piezas encajan en el árbol real?                 | Cada cambio que toca composición            |
| **Smoke**       | ¿Funciona fuera del laboratorio?                      | Antes de release o cuando el riesgo lo pide |
| **Sonda**       | ¿La garantía resiste un ataque o un borde?            | Riesgo alto                                 |

### 6.2 Matriz obligatoria

| Cambio                           | Verificación mínima                                                   |
| -------------------------------- | --------------------------------------------------------------------- |
| Documentación                    | Revisión de enlaces y claridad                                        |
| UI o cliente                     | `test` + smoke web o CDP                                              |
| Capacidad nueva                  | `test` + contrato de plataforma + smoke del camino real               |
| `fs`, `shell`, `web`, `approval` | Todo lo anterior + sonda adversarial                                  |
| Formato de sesión o perfil       | Prueba de lectura/escritura + migración o cuarentena + compatibilidad |
| API pública o CLI                | Contrato + prueba de ayuda/flag + aviso de deprecación si toca        |
| Dependencia                      | `verify` + revisión de licencia y seguridad                           |

### 6.3 Reglas

- **`verify` es obligatorio** antes de integrar cambios de código o configuración de paquetes y
  antes de publicar. Los cambios puramente documentales no requieren `check` ni `verify`: se
  verifican revisando enlaces y claridad (§6.2).
- **Las pruebas de bug nacen en rojo.** Una prueba que nunca falló no demuestra que el defecto
  estuviera cubierto.
- **Los smokes no están en `verify`.** Son opt-in, usan piezas reales y su resultado es diagnóstico
  ([`smoke-tests.md`](smoke-tests.md)).
- **Nada de reintentos para tapar flakes.** Un test inestable se cuarentena con `P` y se arregla en
  el release.
- **Presupuesto de tiempo:** `verify` ≤ 3 minutos en la máquina de desarrollo. Si se pasa, se parte
  la suite o se optimiza; no se recorta cobertura.

### 6.4 Recuentos y versiones

No se copian en documentos vivos. La referencia es la salida de las tareas de verificación y el
`CHANGELOG` de cada release; un documento que necesite un número lo cita con fecha o release, no
como estado permanente.

---

## 7. Documentación

La documentación se organiza en dos árboles, y solo dos:

- `docs/` — guías de usuario vigentes: uso por runtime, proveedores, capacidades, plataformas y
  versiones.
- `dev-docs/` — registro de desarrollo y material provisional.

La organización interna de cada árbol no es una taxonomía cerrada: este documento no fija una
plantilla obligatoria de front-matter. La regla es de frontera: un documento de usuario no lleva
planes, decisiones ni historia; uno de desarrollo no se presenta como guía de uso y no duplica las
guías de `docs/`.

### 7.1 Un solo sitio para cada número

- Versiones: `deno.json` y manifiestos.
- Recuentos: la salida de las tareas y el `CHANGELOG`.
- Formatos: la `D` que los define; el texto en [`decisiones.md`](decisiones.md).
- Decisiones: [`decisiones.md`](decisiones.md) contiene el texto; el log solo las menciona.
- Deuda: [`deuda.md`](deuda.md); las notas de diseño enlazan a él.

### 7.2 Log y archivo

- `development-log.md` es **uno solo**. No se parte por eras ni se duplica en archivos por versión.
- El log cuenta lo construido y **menciona** las `D`; no las escribe ni registra estado.
- [`decisiones.md`](decisiones.md) contiene el texto completo de todas las `D`.
- Los planes y revisiones cerrados se archivan en `dev-docs/archive/` sin reescribirse.
- No hay directorios de frentes ni de cortes: el trabajo se registra en el log y la deuda en
  `deuda.md`.

El log no se reescribe: se añade. Si una decisión se retira, se marca en el log y en
`decisiones.md`; si una deuda se cierra, se mueve en `deuda.md` con su evidencia.

---

## 8. Compatibilidad y versionado

### 8.1 Superficie pública

La clasificación de estabilidad es la de D326: el núcleo estable (la librería publicada y los
formatos persistentes de sesión y perfil) sigue §8.2; las superficies de aplicación (CLI, API
HTTP/SSE, ACP y clientes web) conservan su política documentada; el contrato A2UI y los subpaths de
`@rorqual/webui` están en evolución.

Desde 0.1.0 son públicas y requieren política:

- Los paquetes de `deno.json` y sus exports.
- La CLI: modos, flags, comandos y variables de entorno documentadas.
- La API HTTP: rutas, SSE, onboarding, modos de ejecución y endpoints de A2UI.
- El formato de sesión (`.jsonl`) y el esquema de perfil.
- El contrato de extensión: manifiesto, `Composition` y puertos.
- El contrato A2UI y su catálogo.

Lo demás es interno y puede cambiar sin aviso, pero se documenta igual.

### 8.2 Semver pre-1.0

- `0.MINOR.PATCH`. Un `MINOR` puede romper, pero **no en silencio**: se anuncia, se documenta y, si
  toca datos, se migra.
- `PATCH`: solo correcciones compatibles.
- El versionado es en bloque: todos los paquetes publicados de la familia comparten versión y se
  publican juntos (D326).
- Después de 1.0, semver estricto: ruptura solo en `MAJOR`.
- Un cambio rupturista sin aviso no es un `MINOR`: es un incidente.

### 8.3 Deprecación

- Pre-1.0: al menos un `MINOR` con aviso; retirada en el siguiente `MINOR`.
- Post-1.0: al menos un `MINOR` con aviso; retirada en el siguiente `MAJOR`.
- El aviso es visible: warning en CLI, nota en `CHANGELOG`, entrada en `docs/versiones.md`.
- Una superficie deprecada sigue funcionando y sigue cubierta por pruebas.

### 8.4 Formatos persistentes

- Un cambio de formato sube la versión y deja un lector para la anterior durante al menos un
  `MINOR`.
- Se migra al escribir o se pone el archivo en cuarentena con un mensaje accionable. Nunca se
  descarta el dato del usuario en silencio.
- `.rorqual` deja de ser descartable: desde 0.1.0 contiene sesiones, perfiles y credenciales.
- La migración tiene prueba propia y smoke con un archivo real de la versión anterior.

### 8.5 Backports

- Solo seguridad y `S1` se backportean a la última `MINOR`.
- El resto va hacia adelante.
- Un backport lleva su propia entrada de `CHANGELOG` y su prueba de regresión.

---

## 9. Release

### 9.1 Cadencia

- **Sin cadencia fija.** Se publica cuando hay un conjunto de cambios verificado y una versión que
  lo represente; el calendario no es un compromiso.
- **`PATCH` cuando haga falta**, con `S1` en 48 horas.
- Una release no se retrasa para incluir un cambio: si no está listo, espera a la siguiente.
- La puerta de verificación es obligatoria aunque no haya fecha.

### 9.2 Preparación del tag

Cuando se decide publicar, se congela el alcance:

- Solo entran correcciones con prueba y revisiones de release.
- No entran refactors, cambios de formato ni capacidades nuevas.
- Un cambio que no llegó espera a la siguiente release; no se fuerza.

### 9.3 Checklist de release

- [ ] Todos los cambios de la release tienen verificación y entrada en `CHANGELOG`.
- [ ] Cero `S1` abiertas; presupuesto de `S2` cumplido.
- [ ] `deno task verify` en 0.
- [ ] `CHANGELOG.md` completo, con Added/Changed/Deprecated/Removed/Fixed/Security.
- [ ] Versiones de todos los paquetes iguales y actualizadas.
- [ ] `LICENSE` presente y declarada en cada manifiesto.
- [ ] `deno task test:platform:*` en 0 en los tres hosts.
- [ ] Smokes de riesgo ejecutados: web/CDP, proveedores, contención, autoría, ACP o MCP según la
      release.
- [ ] Instalación limpia desde los artefactos en Deno, Node y Bun, en directorios temporales.
- [ ] JSR y npm en seco: contenido, exports, tipos y `bin`.
- [ ] `README.md` y las guías de `docs/` describen la versión que se publica.
- [ ] Recuentos y versiones verificados contra la salida de las tareas.
- [ ] Tag `v<versión>` y notas de release.
- [ ] Publicación en una sola operación, misma versión y mismo tag.
- [ ] Smoke de instalación posterior a la publicación.
- [ ] Retrospectiva agendada.

### 9.4 Publicación y después

- La publicación es un acto único: JSR y npm en pareja, desde el mismo tag, como fija
  [`distribucion.md`](distribucion.md).
- Si un paquete falla, se corrige y se publica un `PATCH`; no se deja un registro desalineado.
- Las notas de release citan los cambios y las `D` principales, no el diff.
- Se anuncia la deprecación antes de la retirada, no después.

### 9.5 Rollback e incidente

- Un fallo de release se corrige con `PATCH`; solo se retira una versión por seguridad o corrupción.
- Todo incidente deja: causa, impacto, corrección, prueba de regresión y entrada en el registro.
- No se borra la versión problemática de la historia; se depreca y se documenta.

---

## 10. Rituales y roles

| Ritual                           | Frecuencia          | Duración | Salida                                                                             |
| -------------------------------- | ------------------- | -------- | ---------------------------------------------------------------------------------- |
| **Triage**                       | Semanal             | 30 min   | Bugs priorizados, `P` revisadas, próxima release                                   |
| **Revisión de release**          | Antes del tag       | 1 h      | Checklist de release firmado                                                       |
| **Retrospectiva**                | Tras cada `0.MINOR` | 45 min   | Una mejora de método como máximo, anotada en este documento                        |
| **Revisión trimestral de deuda** | Cada 3 meses        | 1 h      | `S3`/`S4` cerradas, rebajadas o descartadas; severidad y release de `S2` revisadas |

**Roles** (pueden ser la misma persona, pero el sombrero se declara):

- **Dueño de área:** mantiene la nota, prioriza `P` y propone cambios.
- **Dueño de cambio:** implementa, verifica y registra.
- **Revisor:** contrasta la puerta y el riesgo; no es el autor.
- **Release manager:** ejecuta el checklist, publica y coordina el rollback.

---

## 11. Métricas

| Métrica                        | Objetivo            | Fuente                       |
| ------------------------------ | ------------------- | ---------------------------- |
| Defectos escapados por release | ≤ 1 `S2` o superior | Incidentes y `P`             |
| `S1` abiertas                  | 0 al publicar       | `deuda.md`                   |
| Tendencia de `S2`              | no creciente        | `deuda.md`                   |
| Rupturas no anunciadas         | 0                   | `CHANGELOG` y `versiones.md` |
| Duración de `verify`           | ≤ 3 min             | `deno task verify`           |
| Tasa de flakes                 | < 1 %               | Suite                        |

**Anti-métricas:** líneas de código, número de commits, cantidad de pruebas, número de decisiones y
horas trabajadas. No miden el producto y premian justo lo que el método quiere evitar.

---

## 12. Revisión del método

El método se revisa al cerrar cada `0.MINOR` o cuando deja de describir la práctica. Un cambio de
método se anota en este documento y en [`development-log.md`](development-log.md); no es una `D` ni
va al `CHANGELOG`. El plan de adopción de 0.1.0 y los criterios de 90 días quedaron como historia.

---

## 13. Plantillas

### 13.1 Decisión

```markdown
**D311 · Título.** (propuesta | aceptada | implementada | cerrada | deprecada | reemplazada |
retirada)

**Contexto.** … **Alternativas.** … **Decisión.** … **Consecuencias y lo que se asume.** …
**Verificación.** … **Compatibilidad.** …
```

### 13.2 Deuda

```markdown
| P64 | Título | S3 | `área` | MINOR | Comprobación concreta | [`nota.md`](nota.md) |
```

### 13.3 Revisión

- [ ] La comprobación de aceptación se cumple con evidencia, no con una afirmación.
- [ ] El alcance no creció respecto de lo propuesto.
- [ ] Las pruebas nuevas fallan sin el cambio.
- [ ] La superficie pública no cambió o el cambio está declarado.
- [ ] La migración existe si el formato cambió.
- [ ] La documentación, `decisiones.md`, `deuda.md` y `development-log.md` están al día.
- [ ] La deuda abierta tiene severidad, dueño y salida.
- [ ] Hay un plan de reversión para el riesgo alto.

### 13.4 Retrospectiva

1. ¿Qué funcionó y se debe conservar?
2. ¿Qué se desvió y por qué?
3. ¿Qué métrica empeoró?
4. ¿Cuál es **un** cambio de método para el próximo release?
5. ¿Dónde se anota el cambio?

---

## Apéndice A. Cambios de método

| Fecha      | Cambio                                                                                                            | Motivo                                                                                                 |
| ---------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| 2026-12-17 | Se retiran frentes y cortes; la deuda pasa a [`deuda.md`](deuda.md); no hay cadencia fija.                        | El método exigía artefactos que nunca se usaron; la deuda estaba dispersa y la cadencia no se cumplía. |
| 2026-12-25 | `CHANGELOG.md` registra solo cambios de versión (al preparar una release), sin sección `Sin publicar` por commit; los cambios puramente documentales no requieren `check` ni `verify`. | Evitar duplicar el registro por commit entre `development-log.md` y `CHANGELOG.md`, y alinear `AGENTS.md`/§3.4/§6.3 con §6.2. |

La revisión de 0.1.0 y la comparación con el método anterior viven en
[`metodologia-historica.md`](metodologia-historica.md).

## Apéndice B. Mapa de artefactos

```text
docs/                            documentación de usuario
  README.md                      índice de usuario
  uso.md                         modos, cliente web, perfiles y sesiones
  uso-deno.md, uso-node.md, uso-bun.md
  proveedores.md, capacidades.md, plataformas.md
  versiones.md                   compatibilidad, deprecación y migraciones

dev-docs/                        registro de desarrollo y material provisional
  README.md                      índice de desarrollo y reglas para agentes
  metodologia-historica.md       diagnóstico histórico; no se actualiza
  metodologia.md                 este documento; manual operativo
  decisiones.md                  texto completo de todas las D
  deuda.md                       registro único de deuda abierta y cerrada
  development-log.md             log único: trabajo y menciones D, sin estado
  mejoras/                       notas y propuestas no comprometidas
  confianza.md, modelo-extensiones.md
  archive/                       historia; no se reescribe

CHANGELOG.md                     notas de release (raíz)
```

## Apéndice C. Qué no se hace

- No se abren fases, `M`, etapas, frentes ni cortes.
- No se copian recuentos en la guía, el README o las notas.
- No se cierra un cambio sin verificación ni sin registro en el log.
- No se escriben entradas por commit (`Sin publicar`) en `CHANGELOG.md`: se compila al preparar una
  release.
- No se publica una release con `S1` abiertas.
- No se retira una superficie pública sin aviso y migración.
- No se reescribe un documento archivado.
- No se usa el número de pruebas como medida de progreso.
- No se cambia el método sin anotarlo en este documento y en el log.
- No se duplica la deuda en las notas: se enlaza a [`deuda.md`](deuda.md).
