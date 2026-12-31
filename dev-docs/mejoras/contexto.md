# Contexto

| Campo     | Valor                                                                                                                           |
| --------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Origen    | Deuda **P12** de la etapa 4 (M8/M9): lo que quedó fuera al implementar prompt, instrucciones, medición de tokens y compactación |
| Estado    | **Documento de referencia.** Menú de piezas para mejorar o incorporar: no es un plan, no compromete orden, entregas ni fechas   |
| Ámbito    | Prompt, instrucciones, medición de tokens, compactación, recuperación y memoria del contexto                                    |
| Evidencia | Código de Rorqual y de los sistemas comparados |
| Relación  | [`mejoras-pendientes.md`](../archive/mejoras-pendientes.md#L307-L352) (M8, M9 y P12), [`fase-9-plan.md`](../archive/fase-9-plan.md)     |

## 0. Cómo leerlo

Cada pieza se cuenta con el mismo orden: **el hueco** en Rorqual, **cómo lo resuelven otros
sistemas** y **qué opciones hay**. No lleva veredicto ni prioridad: las piezas se pueden tomar por
separado y cada una dice su coste y sus dependencias. La §12 dice cuáles dan más por lo que cuestan
y cuáles conviene dejar fuera; la §13 agrupa combinaciones posibles, sin compromiso; la §14 recoge
las preguntas que habría que responder antes de adoptar cualquiera.

La escala de coste es la de [`mejoras-pendientes.md`](../archive/mejoras-pendientes.md#L45-L53): **pequeña**
cabe en una entrega con tests y documentación; **mediana** es una fase corta con decisiones nuevas;
**grande** exige un plan de fase completo.

El scoping por agente que P12 también listaba **ya está cerrado** por M11 (D193–D200): el subagente
tiene su propia sesión y su sección de ámbito. No es una pieza abierta y no aparece aquí.

Además, **D331** corrigió el cálculo y el corte de la compactación existente: `selectCompactionCut`
opera solo sobre el tramo posterior a la última compactación (sin cortes no-op), permite cortar en
fronteras seguras `assistant` dentro de turnos largos con herramientas, acota el presupuesto del
sumarizador (`MAX_TOOL_CALL_INPUT_CHARS`, `MAX_MESSAGE_CHARS` y `maxChars`) y `contextOf` descarta
el `usage` pre-compactación para que el medidor refleje el tamaño real tras compactar. Las diez
piezas de este menú siguen siendo el trabajo abierto de **P12**.

## 1. Índice de piezas

| Pieza                              | Qué compra                                      | Coste   |
| ---------------------------------- | ----------------------------------------------- | ------- |
| 2. Poda de resultados de tools     | Menos contexto y menos que resumir              | Mediana |
| 3. Imágenes y contenido multimodal | Poder enviar imágenes, con o sin offload        | Grande  |
| 4. Overflow recovery               | No perder el turno cuando el proveedor rechaza  | Pequeña |
| 5. Compactación asíncrona          | Quitar el resumen del camino crítico            | Mediana |
| 6. Instrucciones                   | Frescura de `AGENTS.md` sin reiniciar           | Pequeña |
| 7. Resumen de rama                 | Bifurcar o navegar sin pagar el contexto entero | Mediana |
| 8. Ensamblado y prompt forzado     | Control del despliegue sobre el system prompt   | Pequeña |
| 9. Catálogo de modelos y coste     | Operar con ventana, salida y presupuesto        | Mediana |
| 10. Tokenizer real                 | Precisión de la medición                        | Grande  |
| 11. Volver a mirar lo resumido     | Compactación reversible para el modelo          | Mediana |

## 2. Poda de resultados de tools

**El hueco.** Rorqual no recorta resultados antiguos: el texto completo se queda en el mensaje y
nada lo sustituye después. Los límites están en la producción —64 KiB en `shell`, 64 KiB en MCP y 1
MiB en `web`—, de modo que un solo resultado puede rondar los 16 000 tokens y dos llenan la cola
reciente de 20 k. El único recorte ocurre al resumir (`MAX_TOOL_RESULT_CHARS = 2000`,
`MAX_TOOL_CALL_INPUT_CHARS = 2000` y `MAX_MESSAGE_CHARS = 16_000` en
[`compaction.ts`](../../rorqual/src/compaction.ts#L154-L161)), y solo para el modelo que resume
(**D331**). El contexto vivo enviado al modelo principal y la compactación siguen recibiendo los
resultados completos hasta que se compacta.

**En otros sistemas.**

- **DSH** tiene dos capas. La primera poda los nodos de resultado al superar presión: si el texto
  pasa de 8192 code points deja cabeza de 4096, un marcador y cola de 1024, y sustituye el nodo con
  `surfaceOp: replace` para que el recorte sea durable y replayable. La segunda, `spill-policy`,
  acota cada resultado nuevo a 12 500 tokens estimados, guarda el texto completo y deja un
  localizador.
- **pi** trunca en origen (2000 líneas o 50 KB; MCP 20 KB con volcado a fichero) y añade
  `context_edit`, una entrada append-only que **omite o reemplaza** una entrada en la proyección. No
  poda por antigüedad: usa `context_edit` para quitar el intento fallido en la recuperación de
  overflow.
- **OpenCode** también trunca en origen (2000 líneas o 50 KiB, con el completo en un archivo
  retenido siete días) y no poda de forma retroactiva; al resumir recorta a 2000 caracteres.
- **Kilo** poda de forma continua: en cada turno (opt-in), después de compactar y cuando el cuerpo
  de la petición supera un límite. Protege las tools recientes hasta 40 000 tokens, solo actúa si lo
  podado supera 20 000 y mantiene `skill` fuera del recorte. La poda reescribe el estado en sitio y
  marca la tool como compactada.
- **Codex** recorta al **escribir** el historial vivo: cada `FunctionCallOutput` pasa por la
  política del modelo (10 000 bytes por defecto) y el rollout conserva el original. Es una decisión
  de frontera, no una pasada periódica.
- **Hermes** poda sin modelo, con deduplicación byte a byte y referencias inversas, archiva cada
  original byte-exacto antes de sustituirlo y condiciona la poda al estado de la caché del
  proveedor.
- **Autolith** recorta antes de compactar toda salida de tool anterior al turno actual que pase de
  4096 caracteres, con cabeza y cola, y deja una referencia releíble
  (`[Full evidence: read conversation:id/…]`).
- **UniiChat** acota al ingerir (30 000 caracteres) y deja que el árbol de resúmenes comprima; no
  poda nada ya enviado dentro de un turno.

**Opciones.**

1. **Proyección por regla, sin registro.** `contextOf` sustituye los resultados que superan un
   umbral por cabeza, marcador y cola. Es lo más barato y no toca el formato, pero el umbral debe
   fijarse para que el replay sea determinista y no se puede auditar qué se recortó.
2. **Registro aditivo de selección.** Una entrada nueva —del estilo de `context_edit` de pi o del
   `replace` de DSH— guarda qué entradas se omiten o reemplazan. Es durable, auditable y
   reconstruible, y comparte camino con el corte de compactación; exige validar los ids contra la
   rama, como ya hace `assertCut`.
3. **Solo truncado en origen.** Bajar los límites de `shell`, MCP y `web`, como OpenCode y pi. Es
   barato, pero el histórico ya escrito no se recupera y se pierde detalle para siempre.

**Coste y dependencias.** Mediana. Depende de la decisión de formato (entrada aditiva o proyección
pura) y de elegir presupuesto por resultado y por turno. A favor: el log ya es append-only y
`contextOf` ya deriva el contexto, así que la costura existe.

## 3. Imágenes y contenido multimodal

**El hueco.** Rorqual **no soporta imágenes**. `Message.content` es una cadena
([`contracts.ts`](../../rorqual/src/contracts.ts#L8-L13)), los proveedores solo mapean texto y MCP
sustituye cada binario por un diagnóstico con tipo y tamaño antes de que llegue al transcript
([`mcp-tools.ts`](../../rorqual/src/capabilities/mcp-tools.ts#L190-L245)). Por eso el «offload de
imágenes» de P12 no es una pieza independiente: presupone contenido multimodal. Hoy no hay imagen
que descargar.

**En otros sistemas.**

- **DSH** guarda el binario en un attachment store y el bloque de contenido lleva una referencia
  opaca. Al enviar se resuelve a `file_id` o a base64 acotado; si el presupuesto de la ruta se
  excede, el adaptador lanza `IMAGE_OFFLOAD_REQUIRED`, el plugin marca las imágenes más antiguas y
  las sustituye por un placeholder con la ruta local. La decisión queda registrada y es permanente.
- **pi** no hace offload: mantiene el bloque de imagen en base64 y acota el tamaño redimensionando.
  Al resumir descarta las imágenes y, con un modelo sin visión, las cambia por texto.
- **OpenCode** viaja inline por defecto; con `experimental.media_blob` externaliza a una tabla
  `blob` y guarda `media:<sha256>`. Además sustituye las imágenes más antiguas por texto cuando el
  payload inline pasa de 25 MiB, hasta bajar a 15 MiB.
- **Kilo** no tiene offload a disco: al enviar con un resumen completado cambia las partes de media
  por `[Attached mime: name]`, normaliza a 2000 px y 5 MB y omite con aviso las que no caben.
- **Codex** decodifica y redimensiona antes de enviar y sube a un `AttachmentStore`; si el store
  devuelve `File`, la imagen pasa a `ImageReference::File { file_id }`, pero el store por defecto es
  inline, así que en la práctica no hay offload salvo backend que lo implemente.
- **Hermes** no guarda y referencia: en el envío retira las imágenes antiguas de los resultados de
  tool con un texto fijo, con política por límites reales del proveedor (bloques, 24 MB, lotes), y
  re-encodea las que superan 4 MB tras un rechazo.
- **Autolith** valida y normaliza a PNG/JPEG/WebP de 2048 px en un artefacto privado con id estable;
  el registro guarda id, artifact, mime y dimensiones, y la petición reconstruye el data URL.
- **UniiChat** guarda por hash SHA-256, con copia reescalada a 1568 px y 1 MiB; el mensaje solo
  lleva la ruta y `zoom(id, 1)` adjunta la imagen al abrir el mensaje.

**Opciones.**

1. **No tener visión.** Retirar la pieza de P12, documentar el límite y dejar el diagnóstico actual.
   Coste nulo; cierra una deuda que hoy no aplica.
2. **Multimodal con contenido por bloques.** Cambiar `Message.content` a una unión de texto e
   imagen, mapear en los tres proveedores y decidir el almacén (artefacto o directorio de sesión)
   con su recolección. Es la opción grande y la única que habilita capturas, diagramas o imágenes de
   MCP.
3. **Multimodal mínimo sin offload.** Aceptar imágenes pequeñas inline y mantener el recorte por
   tamaño, como pi. Es más barato que la opción 2, pero el contexto crece en bytes de golpe y la
   compactación no puede reducirlo sin descartar la imagen entera.

**Coste y dependencias.** Grande para la opción 2; nula para la 1. Depende de una decisión de
producto (¿la visión entra en el alcance?) y, si entra, del formato de `Message` y de los
proveedores.

## 4. Overflow recovery

**El hueco.** Si el proveedor rechaza la petición por ventana excedida, Rorqual no lo distingue de
cualquier otro fallo: la capa de proveedor lanza `Error("LLM request failed: HTTP 400")` y el cuerpo
solo se observa por `onResponseError` ([`providers.ts`](../../rorqual/src/providers.ts#L39-L45),
[`providers.ts`](../../rorqual/src/providers.ts#L101-L102)). La compactación automática solo se
intenta si hay ventana declarada
([`compaction.ts`](../../rorqual/src/capabilities/compaction.ts#L211-L219)) y el umbral se comprueba
antes de pedir ([`agent.ts`](../../rorqual/src/agent.ts#L75)); un error de contexto termina el run.

**En otros sistemas.**

- **DSH** clasifica el fallo como `CONTEXT_WINDOW_EXCEEDED`, poda la superficie, remide, resume con
  cola retenida 0 (ignora el umbral normal) y devuelve `retry`. El límite es `maxOverflowRetries=1`
  y solo reintenta si la superficie cambió.
- **pi** detecta overflow por regex, por `usage.input` sobre la ventana (overflow silencioso) y por
  stop `length` con salida 0. Antes de reintentar omite el intento fallido y sus resultados de tool
  con `context_edit`, para no dejar tool results huérfanos.
- **OpenCode** clasifica `context-overflow` y exige que no haya salida visible; reintenta una vez
  por step. Su compactación usa una escalera de 85/70/50/35 % del tamaño rechazado y separa
  `payload-too-large`, que reenvía como texto sin media.
- **Kilo** clasifica con unas treinta expresiones regulares y marca la necesidad de compactar; el
  bucle crea una compactación `overflow: true` con replay sintético del turno y dos capas de
  recuperación (payload de 4 MB y fragmentos).
- **Codex** no reintenta: su protección es predictiva, al 90 % de la ventana y al 95 % usable. Un
  `ContextWindowExceeded` del proveedor se propaga y solo deja la ventana marcada como llena.
- **Hermes** separa `context_overflow` de `payload_too_large`, comprime y reinicia la llamada con
  presupuesto de intentos, y hace un defer suave si hay un lock de compresión.
- **Autolith** recupera un rechazo **local** anterior a la red con una compactación y un reintento;
  la compactación tiene tres niveles (quitar razonamiento cifrado, elidir salidas antiguas, texto
  plano y tirar el intercambio más viejo). Un rechazo del proveedor no entra por ese camino.
- **UniiChat** no recupera: un 4xx pasa a `down` y solo reintenta 408/409/429/5xx; evita la ventana
  a priori manteniendo la vista por debajo del límite.

**Opciones.**

1. **Clasificar y reintentar una vez.** Un error tipado —`context_overflow`— en el contrato de
   proveedor, poda antes de resumir, y un `retry` acotado en el loop. Es el camino de DSH, pi,
   OpenCode y Hermes.
2. **Prevención predictiva.** Compactar antes con un margen más agresivo, como Codex. Reduce la
   probabilidad del rechazo, pero no cubre el caso de una estimación mala ni un modelo sin ventana
   declarada.
3. **Admisión local.** Rechazar antes de la red si el presupuesto no cabe y recuperar con una
   compactación local, como Autolith. Es lo más determinista, pero exige tener siempre una
   estimación fiable.

**Coste y dependencias.** Pequeña. Depende de una decisión de contrato: hoy el `Llm` no expone
códigos de error, solo un `Error` con el status en el texto; el error tipado es el prerrequisito.
También hay que decidir si el reintento vive en el proveedor o en el loop: en el loop es más simple
y no obliga a cada adaptador a conocer la compactación.

## 5. Compactación asíncrona, especulativa o nativa

**El hueco.** La compactación de Rorqual es síncrona: `maybeCompact` se espera dentro del turno y el
resumen es una llamada `complete` que bloquea la petición siguiente
([`compaction.ts`](../../rorqual/src/capabilities/compaction.ts#L236-L250)). El coste se paga justo
cuando el contexto ya está lleno, que es el peor momento.

**En otros sistemas.**

- **OpenCode** tiene `precompute`: lanza un resumen en background al 85 % del techo (mínimo 64 k
  tokens medidos, máximo dos fallos) y lo intercambia en la siguiente compactación automática.
  Además admite compactación nativa por proveedor (`compaction.type === "native"`), que se salta el
  precompute y no se puede medir localmente.
- **Hermes** tiene _prepared compaction_ opt-in: un pase en background dentro de una banda del 12 %
  bajo el umbral, y solo hace _splice_ si los mensajes siguen siendo los mismos por `message_uid`.
  Añade compactación nativa de OpenAI Responses con 8192 tokens de margen bajo el trigger local y
  micro-compactación rolling, apagada por defecto porque rompe la caché.
- **Codex** tiene tres motores: resumen local, compactación remota V2 nativa del proveedor y
  `token_budget`, que instala una ventana nueva sin resumir. La asíncrona existe tras la feature
  `async_compaction`, apagada por defecto y en desarrollo; la especulativa arranca al 65 %.
- **Autolith** compacta en idle, antes de que expire la caché, con umbral de 32 768 tokens y 131 072
  caracteres, en el hilo principal pero sin trabajo de usuario.
- **UniiChat** construye hasta 64 nodos en background por lado; el padre suele estar listo antes de
  que la vista lo necesite y el `merge` elige por antigüedad.
- **DSH**, **pi** y **Kilo** compactan en primer plano; ninguno tiene resumen en background.

**Opciones.**

1. **Especulativa con banda y splice condicionado.** Empezar el resumen un poco antes del umbral y
   aplicarlo solo si la cola no cambió, como Hermes (banda del 12 %, `message_uid`). Es la forma
   segura de quitar latencia sin romper la caché.
2. **Nativa del proveedor.** La más barata cuando el proveedor la ofrece, pero ata el contrato a una
   API y no se puede medir en local; Codex, OpenCode y Hermes la tienen siempre como opción, no como
   único camino.
3. **`token_budget` sin resumen.** Instalar una ventana nueva y perder el detalle, como Codex. Es
   barata y determinista, pero incompatible con conservar la conversación.
4. **Medir antes de mover.** Instrumentar cuánto tarda y cuánto cuesta el resumen síncrono y decidir
   con ese dato. Es la opción más honesta si no hay prisa.

**Coste y dependencias.** Mediana para la opción 1; grande para la 2. Depende de que el servicio de
compactación tenga estado (en curso, preparada, aplicada), de un lease contra el store y de
cancelación. También exige decidir qué pasa si el resumen preparado ya no encaja: se descarta sin
escribir, como el resumen fallido de hoy.

## 6. Instrucciones: descubrimiento y recarga

**El hueco.** Las instrucciones se leen **una vez al montar** la sesión: el archivo global y los
`AGENTS.md`/`CLAUDE.md` de los ancestros del workspace, un nombre por directorio, con 32 KiB de
presupuesto ([`instructions.ts`](../../rorqual/src/capabilities/instructions.ts#L42-L46),
[`instructions.ts`](../../rorqual/src/capabilities/instructions.ts#L100-L123)). No hay recarga en
caliente ni descubrimiento en subdirectorios. Además, `FileSystemStat` solo expone `size`, `isFile`
e `isDirectory` ([`fs-local.ts`](../../rorqual/src/capabilities/fs-local.ts#L47-L51)), así que el
puerto no permite comparar fechas.

**En otros sistemas.**

- **DSH** no usa watcher: carga la base antes de la primera petición y reconcilia cuando una tool
  `read`, `write` o `edit` toca una ruta, caminando la cadena de directorios descendientes. Compara
  digests, añade avisos de retirada, aplica presupuesto por cadena y escapa el texto del repositorio
  para que no cierre su propio marco.
- **OpenCode** es el único con watcher real: se suscribe al `Watcher`, hace debounce de 100 ms,
  refresca y publica el delta de instrucciones. Además, el tool `read` descubre los `AGENTS.md` de
  los subdirectorios y los inyecta como mensajes sintéticos durables.
- **Kilo** reevalúa `instruction.system()` en cada paso, así que una edición se ve en el siguiente
  turno sin evento; al leer un archivo sube por los ancestros y adjunta los `AGENTS.md` del subárbol
  una vez por mensaje. Su watcher existente es de VCS, no de instrucciones.
- **Codex** descubre desde la raíz del proyecto (marcadores tipo `.git`) hasta el cwd, con
  `AGENTS.override.md` prioritario y fallbacks configurables. Refresca por step, pero cachea y solo
  relee si cambian las selecciones de entorno o el trust level; no hay watcher para `AGENTS.md`.
- **Hermes** dice explícitamente que «nada vigila archivos»: reconstruye el prompt por épocas de
  refresh y, para subdirectorios, anexa los `AGENTS.md`/`CLAUDE.md`/.cursorrules al resultado de la
  tool, sin tocar el system prompt.
- **Autolith** relee `AGENTS.md` en cada request desde la raíz hasta el cwd, con 16 000 caracteres
  de tope; no desciende a subdirectorios hijos.
- **UniiChat** relee su único archivo de reglas en cada llamada; el prompt maestro es un import de
  build y no se vigila.
- **pi** carga al arrancar y solo refresca con `/reload`; no busca subdirectorios por debajo del
  cwd.

**Opciones.**

1. **Reconciliar por digest antes de `prepare()`.** Sin puerto nuevo: se relee el contenido y se
   compara el hash con el de la sección vigente. Cubre la edición externa con el coste de leer unos
   kilobytes por turno. Es el patrón de DSH adaptado a un puerto sin `watch`.
2. **Añadir `mtime` al puerto.** Comparar fecha y releer solo si cambió. Es más barato por turno,
   pero obliga a tocar los tres hosts y el contrato del puerto.
3. **Descubrir subdirectorios al leer.** Al estilo de Kilo, OpenCode o Hermes: cuando una tool lee
   un archivo, se busca el `AGENTS.md` de sus ancestros y se anexa al resultado de la tool o se
   registra como sección. Conserva el prefijo del prompt y evita reescribirlo.
4. **Watcher real.** Exige un puerto de watch que hoy no existe y una política de debounce; da la
   mejor frescura y el mayor coste de plataforma.

**Coste y dependencias.** Pequeña para la 1 o la 3; mediana para la 2; grande para la 4. Depende de
si la frescura se quiere **por turno** (digest) o **inmediata** (watcher), y de si los
subdirectorios entran en el prompt o se anexan a la tool.

## 7. Resumen de rama

**El hueco.** `fork` copia el prefijo de la rama tal cual, sin resumir
([`sessions.ts`](../../rorqual/src/sessions.ts#L955-L1000)). Bifurcar desde una entrada antigua deja
el trabajo abandonado en el `.jsonl`, pero fuera del contexto de la rama nueva: la rama paga el
contexto entero o pierde lo que quedó atrás.

**En otros sistemas.**

- **pi** es el único con resumen de rama de verdad: `navigateTree` recolecta las entradas desde la
  hoja hasta el ancestro común con el destino y, si se pide, genera un resumen estructurado con
  presupuesto `contextWindow - 16384` que inserta como entrada `branch_summary` en el destino. El
  `fork` a otro archivo no resume.
- **DSH**, **Codex**, **OpenCode**, **Kilo** y **Hermes** copian o truncan el historial sin resumen;
  consideran la copia exacta una decisión de fiabilidad, no una carencia.
- **Autolith** no resume ramas, pero su checkpoint tipado (`intent`, `notes`, `next`, `references`,
  `unsummarized`) con referencias releíbles resuelve el mismo problema por otro lado: el modelo sabe
  qué quedó pendiente y puede releerlo.
- **UniiChat** no tiene ramas; su árbol con `zoom` permite volver al detalle sin resumir la rama.

**Opciones.**

1. **Resumen al destino.** Entrada nueva `branch_summary` aplicada en `contextOf`, con presupuesto
   propio y validación de ids. Es el modelo de pi y el que conserva la forma del árbol.
2. **Resumen perezoso.** No resumir al bifurcar; resumir solo si la rama nueva vuelve a crecer y el
   contexto aprieta. Ahorra una llamada en bifurcaciones de exploración.
3. **No resumir y ofrecer recall.** Dejar la copia exacta y añadir una herramienta para releer la
   rama abandonada (véase §11). Es más barato y no inventa contenido.

**Coste y dependencias.** Mediana. Depende de una entrada de formato nueva (aditiva, como
`compaction`), de un presupuesto de resumen y de decidir si se paga al bifurcar o al navegar.

## 8. Ensamblado de prompt y prompt forzado

**El hueco.** El prompt es un servicio con secciones y parches durables
([`contracts.ts`](../../rorqual/src/contracts.ts#L477-L486)), pero no hay **waterfall de
ensamblado**: para cambiar el prompt hay que reemplazar el componente entero. Tampoco hay prompt
forzado por el despliegue; ACP lo rechaza de forma explícita
([`acp/session.ts`](../../rorqual/src/acp/session.ts#L647-L650)). La deuda de P12 era justamente esa
costura.

**En otros sistemas.**

- **DSH** tiene el waterfall `system-prompt/assemble` sobre secciones, contextos y variables. Una
  sección con `complete: true` se restaura como prompt único y desplaza a las demás; el despliegue
  fuerza persona por prefijo y sufijo y puede desactivar el contexto de runtime.
- **pi** usa `before_agent_start` como waterfall: los handlers mutan las opciones o devuelven un
  `systemPrompt`, que se guarda como `forceSystemPrompt` y se proyecta como único mensaje `system`.
  El despliegue puede fijarlo con `--system-prompt`, `--append-system-prompt`, `SYSTEM.md` o
  `APPEND_SYSTEM.md`.
- **OpenCode** compone `[agent.system | plantilla por herramientas, initial]` y deja que los hooks
  `session.context` muten `event.system` y `event.messages` en sitio. Lo forzado es de build o de
  plugin: `optimize` reemplaza `system[0]` según la familia del modelo e `identity` inserta
  `system[1]`.
- **Kilo** concatena soul, prompt de agente o plantilla por modelo, entorno, memoria, referencias,
  instrucciones, MCP y skills, con hooks `experimental.chat.system.transform`. El `soul.txt` se
  antepone siempre (salvo agentes auxiliares) y `model.prompt` elige plantilla.
- **Codex** arma el prompt en local con `base_instructions` que pueden venir del catálogo del modelo
  o de `config.base_instructions`, incluido el caso de cadena vacía. No tiene contrato de
  ensamblado.
- **Autolith** renderiza una plantilla Org en cada request y admite un override completo
  (`*system-prompt-override*`) además del bloque mutable de `request-context.org`.
- **Hermes** arma el prompt en tres niveles (`stable`, `context`, `volatile`) y lo renderiza una vez
  por sesión; el refresh por época cambia el prefijo. No se confirmó un waterfall de plugins.
- **UniiChat** tiene un prompt maestro y variantes para subagentes, sin override por request.

**Opciones.**

1. **Waterfall de ensamblado con override.** Un evento o servicio que recibe secciones, contextos y
   variables, y donde el despliegue puede marcar una sección como completa y desplazar al resto
   (modelo DSH). Es el que mejor encaja con el registro de secciones que ya existe.
2. **Hook de extensión con prompt forzado.** Un `before_agent_start` que pueda devolver el prompt
   final (modelo pi), manteniendo las secciones en el transcript para el replay.
3. **Seguir con reemplazo de componente.** Es lo que hay; barato, pero el despliegue no puede
   inspeccionar ni forzar sin reescribir la composición.

**Coste y dependencias.** Pequeña o mediana. Depende de una decisión de autoridad: qué puede forzar
el despliegue frente a lo que declara el agente o la extensión, y qué hace ACP cuando un editor
manda `systemPrompt`. Sin esa decisión, el waterfall es solo una costura técnica.

## 9. Catálogo de modelos y coste

**El hueco.** Rorqual solo conoce la ventana, por opción o por metadata del proveedor
([`meter.ts`](../../rorqual/src/capabilities/meter.ts#L9-L10)). No hay catálogo —ventana de salida,
límites por modelo— ni cálculo de coste: el `usage` se persiste tal cual y el contrato declara
explícitamente que no se calcula coste ([`contracts.ts`](../../rorqual/src/contracts.ts#L41-L48)).

**En otros sistemas.**

- **pi** declara `contextWindow` y `maxTokens` por modelo; el `maxTokens` de la petición se recorta
  a la ventana menos lo estimado menos 4096. El coste se calcula por millón de tokens con lectura y
  escritura de caché, escritura de una hora a 2x y tiers por umbral de entrada; el coste reportado
  por el proveedor puede sustituirlo.
- **OpenCode** usa models.dev con `limit.context/input/output` y `cost[]` con tiers por tamaño de
  contexto. El coste de cada respuesta usa lo reportado por el endpoint o, si falta, tokens ×
  tarifa; el output por defecto se ajusta al hueco de la ventana.
- **Kilo** hereda models.dev, con tiers y `context_over_200k`, coste en `Decimal`, razonamiento a
  precio de output y un caso especial para Copilot.
- **Hermes** usa un rate card de models.dev restringido a hosts de primera parte, con estado
  `actual/estimated/included/unknown` y origen explícito; además parsea la ventana del propio error
  del proveedor.
- **Autolith** cachea models.dev con lista blanca por proveedor, precios por configuración o tabla
  Anthropic, y un ledger de coste con límite.
- **UniiChat** tiene catálogo estático por vendor, tarifas con tier `LONG` por encima de 100 k,
  factor por velocidad y 0,01 USD por búsqueda, en micro-USD.
- **DSH** declara ventana y salida máxima, pero no calcula dinero: la metadata de coste de su
  proveedor está a cero.
- **Codex** trae ventana, ventana máxima, umbral de autocompactación y política de truncado; el
  coste por turno lo consulta al backend.

**Opciones.**

1. **Catálogo como dato de despliegue.** Un archivo o plugin con ventana, salida y precios; el coste
   se calcula al leer, no se persiste. Mantiene el núcleo sin dependencias y permite cambiar precios
   sin reescribir historia.
2. **Solo ventana, sin coste.** Dejar el catálogo fuera y seguir con `contextWindow` como hoy. Es lo
   mínimo para compactar; no da presupuesto ni informe de gasto.
3. **Tabla en el núcleo.** Rápida de usar y contraria a la regla de cero dependencias y de
   auditabilidad del núcleo.

**Coste y dependencias.** Mediana para la 1; pequeña para la 2. Depende de decidir si el coste es
dato de producto (se muestra y se presupuesta) o de operador (se registra y se factura fuera), y de
si el catálogo entra por configuración, por plugin o por respuesta del proveedor.

## 10. Tokenizer real

**El hueco.** La medición combina el `usage` del proveedor con una estimación de 4 chars/token para
la cola no medida ([`tokens.ts`](../../rorqual/src/tokens.ts#L7)). El medidor ya admite un estimador
propio ([`meter.ts`](../../rorqual/src/capabilities/meter.ts#L23-L27)), pero no hay implementación
ni la compactación lo usa: solo recibe `charsPerToken`.

**En otros sistemas.**

- **DSH**, **pi**, **OpenCode**, **Kilo**, **Codex** y **Autolith** estiman por caracteres, con
  densidades de 4, 3,5 o correcciones como el factor 1,3 de Kilo. Todos usan el `usage` del
  proveedor como ancla cuando existe.
- **Hermes** calibra el estimador (ASCII, CJK, no ASCII por bytes UTF-8) y persiste un _usage
  anchor_ con el `prompt_tokens` real; además aprende el coste por imagen del uso.
- **UniiChat** es el único con conteo exacto, y solo para Anthropic: llama a `count_tokens` (gratis,
  con 10 s de caché). Para OpenAI estima 1 token por byte y 4096 por imagen.
- Ningún sistema comparado tiene un tokenizer local por modelo.

**Opciones.**

1. **No hacer.** Mantener la heurística y el `usage` como ancla. El sesgo de 4 chars/token es
   conocido y la compactación ya reserva 16 k de margen.
2. **Estimador calibrado sin dependencia.** Distinguir ASCII, CJK y no ASCII, y ajustar la densidad
   por familia de modelo, como Hermes. Coste pequeño y sin binarios.
3. **Tokenizer real por modelo.** Requiere una dependencia por familia, añade peso al binario y solo
   mejora la cola no medida; el `usage` ya corrige el resto. Coste grande y beneficio discutible.

**Coste y dependencias.** Pequeña para la 2; grande para la 3. Depende de si el objetivo es
**decidir mejor cuándo compactar** (la 2 basta) o **facturar al token** (la 3, y aun así el
proveedor manda).

## 11. Volver a mirar lo resumido

**El hueco.** Fuera del listado estricto de P12, pero es la pareja natural de la poda y la
compactación: el `.jsonl` conserva todo, pero el modelo no tiene herramienta para volver a mirarlo.
La compactación es, para el modelo, destructiva. Volver a mirar lo resumido es, además, la mejora de
mayor valor y menor coste de las que se consideran aquí.

**En otros sistemas.**

- **UniiChat** resuelve el problema en la estructura: árbol binario de resúmenes con `zoom(id, n)`,
  que abre un nodo en sus dos mitades y `zoom(id, 1)` devuelve el mensaje completo paginado, con
  imágenes cuando toca.
- **Autolith** guarda en el checkpoint referencias (`:conversation`, `:sequence`) que se releen con
  el resource `conversation:id`; lo no resumido se nombra.
- **pi** tiene `context_edit` y el árbol de sesión; **OpenCode** y **Kilo** ofrecen `grep`/`glob`
  sobre el proyecto, no sobre la sesión.
- **Codex** conserva rollouts y los indexa; **DSH** conserva el log y el localizador de `spill`,
  pero sin herramienta para releerlo; **Hermes** tiene búsqueda FTS5 sobre la memoria, no sobre el
  turno.

**Opciones.**

1. **Herramienta de expansión.** Una tool `session_expand`/`session_search` que lea el `.jsonl` por
   id o por texto y devuelva el tramo pedido. Barata, no toca formato y convierte la compactación en
   reversible desde el punto de vista del modelo.
2. **Referencias releíbles en la entrada de compactación.** Al estilo de Autolith: el resumen
   incluye ids de lo que quedó fuera y una tool los resuelve. Más estructurado, exige cambiar el
   registro `compaction`.
3. **Zoom por nodos.** El árbol de UniiChat: potente, pero es un formato y un compactor nuevos, no
   una herramienta sobre el log actual.

**Coste y dependencias.** Mediana. Depende de si se prefiere una herramienta genérica sobre el log
(opción 1) o un formato de resumen con referencias (opción 2). La opción 1 no necesita migración.

## 12. Qué merece la pena y qué no

**Alta relación entre lo que cuesta y lo que da.**

- **Overflow recovery.** Pequeña, no toca formato y convierte un fallo duro en un turno recuperado.
  Es la primera pieza de cualquier menú.
- **Poda de resultados de tools.** Mediana, y es la que hace que el resumen sea el último recurso.
  Con los límites actuales (64 KiB por resultado) hay margen de sobra para que se note.
- **Instrucciones por digest.** Pequeña, sin puerto nuevo, y elimina la sensación de que el harness
  «no se entera» de un `AGENTS.md` editado.
- **Ensamblado y prompt forzado.** Pequeña si se limita a la costura; resuelve además qué hacer con
  `systemPrompt` en ACP.
- **Volver a mirar lo resumido.** Mediana y con efectos inmediatos en la confianza del usuario: la
  compactación deja de ser una pérdida invisible.

**Condicionales.**

- **Catálogo y coste.** Útil si hay operación o presupuesto; si el producto es de un solo usuario,
  la ventana basta.
- **Resumen de rama.** Solo compensa si el árbol y la navegación se usan de verdad; si no, la copia
  exacta es más simple y no inventa nada.
- **Compactación especulativa.** Merece la pena después de medir el coste del resumen síncrono; si
  el resumen tarda poco, añade estado y concurrencia para nada.
- **Imágenes.** Solo si la visión entra en el producto. Como pieza de P12 no aplica: hoy no hay
  imagen que descargar.

**Baja prioridad o fuera.**

- **Tokenizer real.** Ningún sistema comparado lo tiene; el `usage` del proveedor es la fuente
  autoritativa y el margen de 16 k absorbe el sesgo.
- **Compactación nativa del proveedor.** Ata el contrato a una API, no se puede medir en local y
  ninguno la usa como único camino.
- **Tablas de precios en el núcleo.** Rompen la regla de cero dependencias y envejecen mal; el
  catálogo es dato de despliegue.
- **Watcher sin puerto.** La frescura por turno cubre el caso sin coste de plataforma.
- **Poda que reescribe el estado en sitio.** El log de Rorqual es la fuente de verdad; el recorte
  debe ser una proyección reconstruible, no una mutación.

## 13. Tres combinaciones posibles

No son fases ni un orden comprometido: son conjuntos que se sostienen solos, para elegir según el
objetivo.

**Mínima — «que las sesiones largas no se rompan».** Overflow recovery y poda de resultados de
tools. Cierra el fallo duro y reduce el contexto sin cambiar el modelo mental: el resumen sigue
siendo el último recurso. Es la combinación con mejor relación coste/riesgo.

**Media — «que el harness se entere del proyecto».** La mínima más instrucciones por digest,
ensamblado de prompt con override y catálogo como dato. Añade frescura, control del despliegue y
operación, sin tocar el formato de sesión salvo lo que pida el ensamblado.

**Amplia — «que la sesión sea navegable».** La media más resumen de rama, herramienta de expansión y
compactación especulativa. Convierte el árbol y el log en algo que el modelo puede usar, y quita el
resumen del camino crítico. Las imágenes quedan aparte: o son un objetivo de producto, o no entran.

## 14. Preguntas que abre

Si alguna pieza se adopta, su pregunta entra como `Q` nueva en
[`mejoras-pendientes.md`](../archive/mejoras-pendientes.md#L848-L936) y se responde con su `D`.

- **Poda.** ¿Proyección por regla o registro aditivo de selección? ¿Qué se conserva, cabeza y cola o
  solo cabeza? ¿El umbral se mide en caracteres o en tokens? ¿La referencia al original es releíble?
- **Imágenes.** ¿La visión entra en el producto? Si entra, ¿el binario vive en el store de
  artefactos o en el directorio de la sesión? ¿Qué política de retención y recolección tiene?
- **Overflow.** ¿El contrato `Llm` expone un código de error tipado o se clasifica por texto? ¿El
  reintento vive en el loop o en el adaptador? ¿Cuántos intentos y con qué condición de avance?
- **Asíncrona.** ¿Se mide primero el resumen síncrono? ¿La especulativa usa banda o porcentaje? ¿El
  splice exige que la cola no haya cambiado? ¿La nativa del proveedor se admite como opción?
- **Instrucciones.** ¿Frescura por turno (digest) o inmediata (watcher)? ¿Los subdirectorios se
  anexan al resultado de la tool o se registran como sección? ¿Se añade `mtime` al puerto?
- **Rama.** ¿Entrada nueva `branch_summary` o reutilizar `compaction`? ¿Se resume al bifurcar o al
  navegar? ¿Qué presupuesto y qué se preserva?
- **Prompt.** ¿Waterfall de ensamblado o hook de extensión? ¿Qué puede forzar el despliegue frente a
  lo que declara el agente? ¿Qué responde ACP a un `systemPrompt`?
- **Catálogo.** ¿Dato de configuración, plugin o respuesta del proveedor? ¿El coste se calcula al
  leer o se persiste? ¿Se muestra en la CLI y en la web?
- **Tokenizer.** ¿Se descarta la pieza y se documenta el sesgo de 4 chars/token?
- **Recall.** ¿Herramienta genérica sobre el log o resumen con referencias? ¿Qué ids se guardan y
  cómo se validan contra la rama?

