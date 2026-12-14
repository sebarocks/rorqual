# Metodología de desarrollo de Rorqual

| Campo           | Valor                                                                                                                                                                                                             |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Estado          | **Propuesta para adoptar en el tag 0.1.0.** Hasta entonces convive con [`metodologia-historica.md`](metodologia-historica.md); desde su adopción, este documento es el manual operativo.                          |
| Vigente desde   | 0.1.0, adoptada al publicar; se revisa al cerrar cada `0.MINOR`.                                                                                                                                                  |
| Ámbito          | Cómo se elige, planifica, implementa, revisa, verifica, documenta y publica el trabajo posterior a 0.1.0.                                                                                                         |
| Base            | [`metodologia-historica.md`](metodologia-historica.md): el diagnóstico de las seis épocas y de la deriva observada.                                                                                               |
| Documentos      | [`decisiones.md`](decisiones.md) (texto de las decisiones), [`development-log.md`](development-log.md) (log), [`README.md`](README.md), [`distribucion.md`](distribucion.md), [`smoke-tests.md`](smoke-tests.md). |
| Última revisión | 2026-12-02, antes de la publicación de 0.1.0.                                                                                                                                                                     |

---

## 1. Principios

1. **Un corte, una puerta.** Un corte entrega una cosa verificable y no se cierra por cansancio ni
   por porcentaje de avance.
2. **La decisión se registra; el código la demuestra.** Una decisión sin validación es una
   propuesta, no un hecho.
3. **La compatibilidad es parte del producto.** Desde 0.1.0 hay usuarios, datos y paquetes que no se
   pueden descartar en silencio.
4. **La deuda tiene dueño, severidad y salida.** Sin esas tres cosas no es deuda: es una idea.
5. **Un solo número, un solo sitio.** Cada recuento, versión o formato tiene una fuente canónica y
   los demás documentos la citan, no la copian.
6. **La historia no se reescribe; el presente no se disfraza.** Lo archivado se marca; lo retirado
   se explica; lo vigente se declara.
7. **El método se revisa por release.** Una retrospectiva por `0.MINOR` puede cambiar como máximo
   una regla, y ese cambio se anota en este documento y en el `CHANGELOG`; no es una `D`.

---

## 2. Unidades y carriles

### 2.1 Las cinco unidades

| Unidad       | Qué es                                                                  | Artefacto                                       | Vida                               |
| ------------ | ----------------------------------------------------------------------- | ----------------------------------------------- | ---------------------------------- |
| **Frente**   | Área estable con dueño: `fs`, `web`, `providers`, `a2ui`, `dist`, …     | `dev-docs/frentes/<área>.md`                    | Mientras el área exista            |
| **Corte**    | Entrega pequeña, de 1 a 10 días, con una puerta de aceptación           | `dev-docs/cortes/<id>.md`                       | Se archiva al cerrar               |
| **Decisión** | Elección de comportamiento o contrato, con alternativas y consecuencias | Entrada `D` en [`decisiones.md`](decisiones.md) | Hasta que se retira o se reemplaza |
| **Deuda**    | Hueco conocido, con severidad, dueño y condición de cierre              | Entrada `P` en el frente                        | Hasta que se cierra o se descarta  |
| **Release**  | Conjunto de cortes publicados con una versión                           | `CHANGELOG.md` y `docs/versiones.md`            | Permanente como historia           |

No se crean nuevas `M`, etapas ni fases. Las que existen quedan en el registro histórico. Un corte
puede tocar varios frentes, pero declara uno principal y los demás como dependencias.

### 2.2 Tres carriles

| Carril            | Para qué                                           | Entra con                         | Sale con                                       | Capacidad por defecto |
| ----------------- | -------------------------------------------------- | --------------------------------- | ---------------------------------------------- | --------------------- |
| **Producto**      | Capacidades, contratos y cambios de comportamiento | Ficha de corte lista              | Puerta cumplida y release asignada             | 70 %                  |
| **Mantenimiento** | Bugs, seguridad, dependencias y compatibilidad     | Bug reproducible o aviso          | Prueba de regresión y release (parche o minor) | 20 %                  |
| **Exploración**   | Prototipos, investigación y notas de frente        | Pregunta escrita y tiempo acotado | Promoción a corte, archivo o descarte          | 10 %                  |

Reglas de convivencia:

- **Exploración no promete release.** Su código vive en `research/`, `examples/` o detrás de una
  bandera; no entra en `verify` como producto ni se documenta como capacidad.
- **Promoción explícita.** Un prototipo se convierte en producto solo con un corte de producto, sus
  decisiones y su puerta. A2UI funcionó así: contrato primero, cortes después.
- **Mantenimiento no espera al siguiente minor** si es `S1`; un parche puede salir cualquier día.
- **Un frente, un corte en curso.** Si un frente necesita dos cortes a la vez, uno está mal cortado.

### 2.3 Límite de trabajo en curso

- Máximo **dos cortes de producto** y **un corte de mantenimiento** abiertos a la vez.
- Un corte bloqueado más de dos días se parquea: se registra el bloqueo, se libera el WIP y se
  retoma cuando exista la condición de salida.
- Un corte que no cabe en diez días se parte. Si no se puede partir, es un frente disfrazado de
  corte.

---

## 3. El ciclo de un corte

### 3.1 Definición de listo (Ready)

Un corte no empieza hasta que estas siete casillas están completas:

- [ ] Problema escrito en una frase, con evidencia de que existe.
- [ ] No objetivos explícitos: qué no se va a hacer.
- [ ] Puerta de aceptación verificable, escrita antes del código.
- [ ] Decisiones identificadas (al menos la principal; las demás pueden abrirse durante el corte).
- [ ] Impacto en compatibilidad declarado: ninguna, aditiva o rupturista con migración.
- [ ] Plan de verificación: suite, contrato, smoke o sonda según el riesgo.
- [ ] Dueño, release objetivo y tamaño estimado (≤ 10 días).

Si falta la puerta o el impacto de compatibilidad, no hay corte: hay una idea.

### 3.2 Ficha de corte

Cada corte tiene una ficha de una página en `dev-docs/cortes/<id>.md`:

```markdown
# Corte C-<id> — <título>

| Campo   | Valor                                            |
| ------- | ------------------------------------------------ |
| Frente  | <área>                                           |
| Release | 0.<minor>.<patch>                                |
| Dueño   | <nombre o sombrero>                              |
| Estado  | listo / en curso / revisión / cerrado / abortado |
| Tamaño  | <días>                                           |

## Problema

Qué falla hoy y cómo se observa.

## No objetivos

Qué queda fuera y por qué.

## Decisiones

D… (una línea por decisión; el detalle vive en el log).

## Puerta de aceptación

La comprobación concreta que debe pasar. Sin adjetivos.

## Verificación

Comandos, pruebas nuevas, smokes y sondas previstas.

## Compatibilidad

Ninguna / aditiva / rupturista. Si es rupturista: migración, aviso y versión.

## Documentación

Qué documento vivo cambia y qué deuda se abre o se cierra.

## Deuda

P… que abre o cierra este corte.
```

### 3.3 Implementación

- **Commits por asunto.** Un commit de ficha, uno de implementación, uno de corrección de revisión.
  El mensaje cita el corte o la `D`: `corte C-12: ...`, `D314: ...`.
- **Prueba primero cuando hay defecto.** La prueba que describe el bug nace en rojo. Si no se puede
  reproducir, no hay arreglo: hay una hipótesis.
- **Guarda de alcance.** Si la puerta exige algo que no estaba en la ficha, se abre otro corte. El
  alcance no crece en silencio.
- **Rama corta si dura más de dos días.** `corte/<id>`, rebasada sobre la base; se integra solo con
  la puerta cumplida. Para cambios de un día, commits directos con el mismo criterio.

### 3.4 Revisión proporcional al riesgo

No todos los cortes necesitan auditoría adversarial. La revisión se escala:

| Riesgo    | Cuándo                                                                                | Qué exige                                                          |
| --------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| **Bajo**  | Documentación, UI presentacional, refactor sin contrato                               | Autorevisión + `verify`.                                           |
| **Medio** | Capacidad nueva, tool nueva, cambio de prompt o de formato aditivo                    | Autorevisión + pruebas de contrato + smoke del camino real.        |
| **Alto**  | `fs`, `shell`, `web`, `approval`, credenciales, formato de sesión/perfil, API pública | Todo lo anterior + sonda adversarial + revisión de compatibilidad. |

La sonda adversarial es un guion reproducible que intenta romper la garantía desde fuera del camino
feliz. Se ejecuta contra el harness real, se documenta en la ficha y se elimina al cerrar. No se
guarda como código de producto.

### 3.5 Definición de terminado (Done)

Un corte se cierra solo si:

- [ ] La puerta de aceptación se cumplió y la evidencia está en la ficha.
- [ ] `deno task verify` sale en 0, con el código de salida real.
- [ ] Las pruebas nuevas cubren el comportamiento y la regresión.
- [ ] La compatibilidad está declarada y, si es rupturista, tiene migración y aviso.
- [ ] `decisiones.md` escribe la decisión; el log registra el trabajo y lo que se asume; la deuda
      queda anotada.
- [ ] `CHANGELOG.md` tiene la entrada del corte en la sección de su release.
- [ ] La ficha se archiva en `dev-docs/archive/cortes/` y el frente queda actualizado.
- [ ] `CHANGELOG.md` y los documentos vivos reflejan el cambio.

### 3.6 Aborto o reencuadre

Un corte se puede abortar. Lo que no se puede es cerrarlo a medias y llamarlo terminado.

- **Reencuadre:** la puerta no se alcanza con el alcance actual; se cierra el corte como abortado,
  se registra por qué y se abre uno nuevo más pequeño.
- **Aborto:** el problema desapareció o la solución cambió de dirección; se documenta y se libera la
  deuda que hubiera abierto.
- **Parqueo:** falta una dependencia externa; se registra la condición de salida y se libera el WIP.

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

Los detalles de implementación no van en la decisión: van en la ficha del corte. La decisión dice
**qué** y **por qué**; la ficha dice **cómo** y **cuándo**.

### 4.2 Estados

| Estado         | Significado                                 | Cuándo se usa                         |
| -------------- | ------------------------------------------- | ------------------------------------- |
| `propuesta`    | Diseño sin aceptar                          | Nota de frente o corte en preparación |
| `aceptada`     | Aprobada, sin código                        | Antes de implementar                  |
| `implementada` | Código existe, falta cerrar la verificación | Durante el corte                      |
| `cerrada`      | Implementada y probada                      | Cierre del corte                      |
| `deprecada`    | Sigue funcionando, con aviso de retirada    | Cambio de superficie pública          |
| `reemplazada`  | Otra `D` la sustituye; se conserva el id    | Evolución de una decisión             |
| `retirada`     | Ya no existe; se conserva como historia     | Retiro de una capacidad               |

`deprecada` y `retirada` no son sinónimos: la primera avisa, la segunda ya no está.

### 4.3 Reglas

- **Numeración global y estable.** Se continúa en `D311`; no se reutiliza un número. Si hay
  colisión, se reenumera y se deja nota visible, como se hizo con D233–D242 → D265.
- **Una decisión por cambio de comportamiento o contrato.** Un refactor puro no lleva `D`; si cambia
  una garantía, sí.
- **Máximo cinco decisiones por corte.** Si un corte necesita más, está mal cortado.
- **No se cierra una `D` sin verificación.** La decisión puede quedar `aceptada` antes del código,
  pero no `cerrada`.
- **Los cambios de documentación y método no son `D`.** Se registran en el documento y en el
  `CHANGELOG`; no consumen un identificador de decisión. `D` se reserva para comportamiento,
  contrato, compatibilidad o arquitectura del producto.

### 4.4 Índice

`dev-docs/decisiones.md` contiene el texto completo de todas las `D`, ordenado por etapa e
identificador. [`development-log.md`](development-log.md) solo las menciona.

---

## 5. Deuda

### 5.1 Ficha

```markdown
**P58 · Título.** Severidad S2 · Dueño: <área> · Release objetivo: 0.3.0

**Qué falta.** … **Por qué no se hace ahora.** … **Condición de cierre.** Una comprobación concreta,
no una intención.
```

### 5.2 Severidad

| Nivel  | Criterio                                                     | Compromiso                                            |
| ------ | ------------------------------------------------------------ | ----------------------------------------------------- |
| **S1** | Pérdida de datos, seguridad, corrupción o bloqueo de release | Cero abiertas al publicar; parche en 48 h si aparece. |
| **S2** | Hueco importante con workaround, o deuda de compatibilidad   | Cerrar o rebajar antes del siguiente `0.MINOR`.       |
| **S3** | Mejora conocida sin urgencia                                 | Revisar en el triage trimestral.                      |
| **S4** | Idea sin compromiso                                          | Se puede descartar sin ceremonia.                     |

### 5.3 Presupuesto

- Cada release cierra al menos tantas `S1`/`S2` como abre.
- Un corte no puede abrir una `S1` nueva sin una fecha de cierre o un corte dedicado.
- Las `S4` con más de dos releases sin movimiento se descartan o se convierten en nota de frente.
- El presupuesto se revisa en la retrospectiva; si no se cumple, se recorta alcance, no se sube el
  límite.

---

## 6. Verificación

### 6.1 Niveles

| Nivel           | Qué responde                                          | Cuándo                                      |
| --------------- | ----------------------------------------------------- | ------------------------------------------- |
| **Unidad**      | ¿La pieza hace lo que dice?                           | Cada cambio                                 |
| **Contrato**    | ¿La superficie pública se cumple en Deno, Node y Bun? | Cada cambio de contrato                     |
| **Integración** | ¿Las piezas encajan en el árbol real?                 | Cada corte que toca composición             |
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

- **`verify` es obligatorio** antes de integrar y antes de publicar. Un cierre sin `verify` en 0 no
  existe.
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
- Deuda: el frente o el corte; la decisión enlaza.

### 7.2 Log y archivo

- `development-log.md` es **uno solo**. No se parte por eras ni se duplica en archivos por versión.
- El log cuenta lo construido y **menciona** las `D`; no las escribe ni registra estado.
- [`decisiones.md`](decisiones.md) contiene el texto completo de todas las `D`.
- Los planes y revisiones cerrados se archivan en `dev-docs/archive/` sin reescribirse.
- Las fichas de corte nuevas viven en `dev-docs/cortes/` y se archivan en
  `dev-docs/archive/cortes/`.

El log no se reescribe: se añade. Si una decisión se retira, se marca en el log y en
`decisiones.md`.

---

## 8. Compatibilidad y versionado

### 8.1 Superficie pública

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

- **`0.MINOR` cada cuatro semanas**, salvo que no haya nada que publicar.
- **`PATCH` cuando haga falta**, con `S1` en 48 horas.
- Una release no se retrasa para incluir un corte: el corte espera a la siguiente.
- El calendario es una guía; la puerta es obligatoria.

### 9.2 Congelación

Tres días hábiles antes del tag:

- Solo entran correcciones con prueba y revisiones de release.
- No entran refactors, cambios de formato ni capacidades nuevas.
- Si un corte no llegó, se saca de la release y se reasigna; no se fuerza.

### 9.3 Checklist de release

- [ ] Todos los cortes de la release cerrados con su puerta.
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
- [ ] `README.md` y `docs/uso.md` describen la versión que se publica.
- [ ] Recuentos y versiones verificados contra la salida de las tareas.
- [ ] Tag `v<versión>` y notas de release.
- [ ] Publicación en una sola operación, misma versión y mismo tag.
- [ ] Smoke de instalación posterior a la publicación.
- [ ] Retrospectiva agendada.

### 9.4 Publicación y después

- La publicación es un acto único: JSR y npm en pareja, desde el mismo tag, como fija
  [`distribucion.md`](distribucion.md).
- Si un paquete falla, se corrige y se publica un `PATCH`; no se deja un registro desalineado.
- Las notas de release citan los cortes y las `D` principales, no el diff.
- Se anuncia la deprecación antes de la retirada, no después.

### 9.5 Rollback e incidente

- Un fallo de release se corrige con `PATCH`; solo se retira una versión por seguridad o corrupción.
- Todo incidente deja: causa, impacto, corrección, prueba de regresión y entrada en el registro.
- No se borra la versión problemática de la historia; se depreca y se documenta.

---

## 10. Rituales y roles

| Ritual                           | Frecuencia          | Duración | Salida                                                      |
| -------------------------------- | ------------------- | -------- | ----------------------------------------------------------- |
| **Triage**                       | Semanal             | 30 min   | Bugs priorizados, `P` revisadas, WIP ajustado               |
| **Kickoff de corte**             | Al empezar          | 15 min   | Ready completo y ficha publicada                            |
| **Revisión de release**          | Antes del tag       | 1 h      | Checklist de release firmado                                |
| **Retrospectiva**                | Tras cada `0.MINOR` | 45 min   | Una mejora de método como máximo, anotada en este documento |
| **Revisión trimestral de deuda** | Cada 3 meses        | 1 h      | `S3`/`S4` cerradas, rebajadas o descartadas                 |

**Roles** (pueden ser la misma persona, pero el sombrero se declara):

- **Dueño de frente:** mantiene la nota, prioriza `P` y propone cortes.
- **Dueño de corte:** escribe la ficha, implementa, verifica y cierra.
- **Revisor:** contrasta la puerta y el riesgo; no es el autor.
- **Release manager:** ejecuta el checklist, publica y coordina el rollback.

---

## 11. Métricas

| Métrica                        | Objetivo                   | Fuente                       |
| ------------------------------ | -------------------------- | ---------------------------- |
| Tiempo de ciclo por corte      | mediana ≤ 7 días           | Fichas de corte              |
| Defectos escapados por release | ≤ 1 `S2` o superior        | Incidentes y `P`             |
| `S1` abiertas                  | 0 al publicar              | Frentes                      |
| Tendencia de `S2`              | no creciente               | Frentes                      |
| Rupturas no anunciadas         | 0                          | `CHANGELOG` y `versiones.md` |
| Duración de `verify`           | ≤ 3 min                    | `deno task verify`           |
| Tasa de flakes                 | < 1 %                      | Suite                        |
| Cadencia                       | ≥ 1 `MINOR` cada 4 semanas | Tags                         |

**Anti-métricas:** líneas de código, número de commits, cantidad de pruebas, número de decisiones y
horas trabajadas. No miden el producto y premian justo lo que el método quiere evitar.

---

## 12. Plan de adopción

### 12.1 En el tag 0.1.0

1. Adoptar este documento en el release 0.1.0.
2. Mantener un solo `development-log.md`; no crear logs por era.
3. Adoptar `dev-docs/decisiones.md`, `dev-docs/frentes/`, `dev-docs/cortes/` y
   `dev-docs/archive/cortes/`; crear `docs/versiones.md` y `CHANGELOG.md`.
4. Actualizar el índice y los enlaces a `decisiones.md`.

### 12.2 Los tres primeros cortes

| Corte                             | Entrega                                                                            | Puerta                                                                 |
| --------------------------------- | ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| **C-001 · Higiene documental**    | `decisiones.md`, enlaces y banners                                                 | Enlaces resueltos y cero recuentos duplicados                          |
| **C-002 · Ingeniería de release** | Checklist, `CHANGELOG`, instalación limpia en los tres hosts y publicación en seco | Una release de prueba publicada y reinstalada                          |
| **C-003 · Compatibilidad**        | `versiones.md`, avisos de deprecación y migración de sesión/perfil                 | Un archivo de la versión anterior se migra o se cuarentena con mensaje |

### 12.3 Criterios de éxito a 90 días

- Dos `0.MINOR` publicadas con el checklist completo.
- Cero `S1` abiertas y tendencia de `S2` no creciente.
- Mediana de corte ≤ 7 días.
- Cero rupturas no anunciadas.
- Una retrospectiva por release con, como máximo, un cambio de método.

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
**P58 · Título.** S2 · Dueño: <área> · Release objetivo: 0.3.0

**Qué falta.** … **Por qué no se hace ahora.** … **Condición de cierre.** …
```

### 13.3 Revisión

- [ ] La puerta se cumple con evidencia, no con una afirmación.
- [ ] El alcance no creció respecto de la ficha.
- [ ] Las pruebas nuevas fallan sin el cambio.
- [ ] La superficie pública no cambió o el cambio está declarado.
- [ ] La migración existe si el formato cambió.
- [ ] La documentación y el `CHANGELOG` están al día.
- [ ] La deuda abierta tiene severidad y salida.
- [ ] Hay un plan de reversión para el riesgo alto.

### 13.4 Retrospectiva

1. ¿Qué funcionó y se debe conservar?
2. ¿Qué se desvió y por qué?
3. ¿Qué métrica empeoró?
4. ¿Cuál es **un** cambio de método para el próximo release?
5. ¿Dónde se anota el cambio?

---

## Apéndice A. Comparación con el método anterior

| Aspecto           | Hasta 0.1.0                   | Desde 0.1.0                                       | Por qué                                              |
| ----------------- | ----------------------------- | ------------------------------------------------- | ---------------------------------------------------- |
| Unidad de entrega | Fase, `M`, etapa              | Corte                                             | Unidad pequeña, una puerta, reversible               |
| Plan              | Paper, plan de fase, nota     | Ficha de corte + frente                           | El plan se escribe para ejecutarse, no para archivar |
| Trabajo en curso  | Sin límite explícito          | 2 producto + 1 mantenimiento                      | Evita frentes paralelos y cierres tardíos            |
| Revisión          | Uniforme, con auditoría       | Proporcional al riesgo                            | No se paga auditoría donde no aporta                 |
| Compatibilidad    | Se podía descartar `.rorqual` | Contrato público y migración                      | Hay usuarios y datos desde 0.1.0                     |
| Release           | Pendiente                     | Cadencia, checklist y rollback                    | Publicar es parte del producto                       |
| Recuentos         | Repetidos en guías y README   | Solo la salida de las tareas y el `CHANGELOG`     | La deriva ya se observó                              |
| Log               | Un archivo de 4600 líneas     | Log único, sin estado; texto de decisiones aparte | Navegabilidad y fuentes separadas                    |
| Deuda             | `P` sin severidad             | `P` con severidad y presupuesto                   | Priorizar sin discusión                              |
| Métricas          | Recuento de pruebas           | Ciclo, escapes, deuda, deriva                     | Medir resultado, no actividad                        |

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
  development-log.md             log único: trabajo y menciones D, sin estado
  frentes/<área>.md              nota viva por frente
  cortes/<id>.md                 ficha de corte activa
  confianza.md, modelo-extensiones.md
  archive/                       historia; no se reescribe
    cortes/                      fichas de corte cerradas

CHANGELOG.md                     notas de release (raíz)
```

## Apéndice C. Qué no se hace

- No se abren fases nuevas ni se renumeran las viejas.
- No se copian recuentos en la guía, el README o las notas.
- No se cierra un corte sin puerta, sin `verify` o sin `CHANGELOG`.
- No se publica una release con `S1` abiertas.
- No se retira una superficie pública sin aviso y migración.
- No se reescribe un documento archivado.
- No se usa el número de pruebas como medida de progreso.
- No se cambia el método sin retrospectiva y sin actualizar este documento.
