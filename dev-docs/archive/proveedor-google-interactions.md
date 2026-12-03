# Proveedor Google AI: Interactions en lugar de GenerateContent

> **Histórico.** Implementado por D302. Se conserva como registro; el plugin actual está en
> [`../../plugins/llm-google/`](../../plugins/llm-google/).

| Campo      | Valor                                                                                                                              |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Estado     | **Aprobado; cortes 0–3 implementados.** Corrección directa de una decisión de API tomada sin registro.                             |
| Ámbito     | `plugins/llm-google`, plantilla `google`, modo `config`, documentación y pruebas.                                                  |
| Sustituye  | GenerateContent. Se elimina del código y de la configuración.                                                                      |
| No toca    | Kernel de proveedores, transporte, credenciales, `.jsonl`, sesiones ni extensiones.                                                |
| Evidencia  | [Interactions](https://aistudio.google.com/docs/interactions-overview.md), [migración](https://aistudio.google.com/docs/migrate-to-interactions.md), [API](https://aistudio.google.com/api-reference/interactions-api.md). |

## 1. Corrección

Se implementó GenerateContent sin una decisión explícita. Google recomienda Interactions para
proyectos nuevos y considera GenerateContent legacy. Se elimina GenerateContent y se implementa
Interactions como única API del proveedor.

## 2. Qué se borra

- Dialecto `google-generate-content`, `generateContentUrl` y el cuerpo
  `contents`/`parts`/`functionDeclarations`.
- Replay a nivel de parte (`thoughtSignature`) y cualquier compatibilidad con GenerateContent. El
  estado opaco de Interactions —pasos `thought`— se reenvía de otra forma y se describe en §3.
- Pruebas, comentarios y documentación que describan ese protocolo como el vigente.
- `google-generate-content` deja de ser un valor utilizable de `providers.json`: solo queda un
  centinela que falla con un mensaje accionable (§5).
- Los ids sintéticos `gcall_<n>` y el emparejamiento por nombre (D285): Interactions siempre entrega
  `id`, `name` y `arguments` en el paso `function_call`.

## 3. Diseño

- Endpoint `POST /v1/interactions`, versión estable `v1` (corte 0).
- Modo **stateless** por defecto: `store=false`, historia completa en `input` y transcript
  propiedad del harness.
- Tools: `[{ type: "function", name, description, parameters }]`; el esquema se filtra al
  subconjunto oficial de `Schema`.
- Tool call: paso `function_call` (`id`, `name`, `arguments`). Tool result: paso
  `function_result` (`call_id`, `name`, `result`).
- Streaming: `stream: true`; se traducen `step.delta` de texto y argumentos, y
  `interaction.completed` aporta pasos, estado y uso.
- Uso: `total_input_tokens`, `total_output_tokens`, `total_cached_tokens`,
  `total_thought_tokens`. `total_tokens` no se proyecta: el contrato deja `total` opcional y el
  dialecto no lo inventa.
- Razonamiento: en stateless los pasos `thought` —con su `signature`— deben devolverse tal como
  llegaron. El sobre de replay guarda **solo** esos pasos; el texto y las llamadas se reconstruyen
  desde el transcript, así que el `.jsonl` no duplica el contenido.
- Errores: cuerpo/evento `error` al log del host; nunca al error del run.

## 4. Cortes

| Corte | Entrega                                                                                                    | Aceptación                                                                                   |
| ----- | ---------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| 0     | Cerrar `v1`/`v1beta` y fixtures oficiales: texto, stream, tool call, tool result, uso y error.              | Los fixtures cubren los campos que lee el dialecto.                                          |
| 1     | `google-interactions` stateless: texto, `complete`, `stream`, sistema, configuración, uso y errores.        | Una ruta Google responde texto y stream con `gemini-4-hydrogen`.                             |
| 2     | Tools: esquema, `function_call`/`function_result`, paralelas, `requires_action` y segundo turno.            | Ciclo llamada → resultado → respuesta completo.                                              |
| 3     | Plantilla `google` en Interactions; borrado de GenerateContent y rechazo del dialecto retirado.            | Una configuración vieja falla con mensaje accionable; `config` no ofrece GenerateContent.     |
| 4     | Smoke real y documentación final.                                                                          | Un operador configura Google desde cero y completa una sesión con tools.                     |

Los cortes 0–3 están implementados y probados con fixtures oficiales. El corte 4 exige una
credencial real: `deno task smoke:providers` es el camino opt-in y todavía no se ejecutó desde este
cambio.

## 5. Configuración

- La plantilla `google` usa `google-interactions`; una ruta sin `dialect` la hereda.
- `dialect: "google-generate-content"` falla cerrado con un mensaje accionable. El plugin registra
  ese id como dialecto **retirado** —no habla ninguna API— porque no intercepta la lectura de
  `providers.json` sin tocar el kernel: la ruta se registra y falla al resolverla, diciendo que se
  borre el campo o se use `google-interactions`.
- No hay migración de archivo ni versión nueva.
- Una sesión con un ciclo de tools de GenerateContent en curso debe abrirse de nuevo; el texto
  existente puede continuar.

## 6. Pruebas

- Fixtures oficiales para texto, stream, tools, uso y error.
- Stateless: la petición lleva `store=false`, sin `previous_interaction_id`, con la historia en
  `input`.
- Replay: el paso `thought` viaja en el turno siguiente y el texto no se duplica en el sobre.
- Stream: `step.delta` de texto y `arguments_delta`; el cierre sin `interaction.completed` falla.
- Migración: ruta sin dialecto → Interactions; dialecto viejo → error accionable; ninguna prueba de
  GenerateContent.
- Smoke real opt-in con `gemini-4-hydrogen`, texto, stream y tools. El paquete suma **25** pruebas
  (`llm-google.test.ts` y `templates.test.ts`).

## 7. Riesgos

- ~~Elegir `v1` o `v1beta` según paridad de campos~~ → **cerrado**: `v1`. La referencia de `v1`
  declara los mismos campos (`input` con pasos, `system_instruction`, `tools`, `generation_config`,
  `stream`, `store`) y los mismos eventos que `v1beta`, y es la versión estable de una API que
  Google ya considera GA. El listado de modelos también existe en `v1`.
- ~~Confirmar la forma exacta de `Step` y de los eventos SSE con fixtures~~ → **cerrado** con la
  referencia oficial: el paso de llamada lleva `id`, `name` y `arguments`; el de resultado,
  `call_id`, `name` y `result`; el de salida, `content`; el de pensamiento, `signature` y `summary`.
  `InteractionSseEvent` cubre `step.start`, `step.delta` (`text`, `arguments_delta`,
  `thought_signature`, `thought_summary`), `step.stop`, `interaction.completed` y `error`.
- ~~Confirmar en stateless qué pasos de pensamiento o firma deben devolverse~~ → **cerrado**: los
  pasos `thought` completos y en su orden, tal como llegaron.
- `store=false` evita la retención de Google; el modo stateful queda fuera de este cambio.

## 8. Documentación oficial

- [Índice de documentación (`llms.txt`)](https://aistudio.google.com/llms.txt)
- [Interactions API](https://aistudio.google.com/docs/interactions-overview.md)
- [Migrar desde GenerateContent](https://aistudio.google.com/docs/migrate-to-interactions.md)
- [Referencia de Interactions](https://aistudio.google.com/api-reference/interactions-api.md)
- [Crear una interacción](https://aistudio.google.com/api-reference/interactions-api/create-interaction.md)
- [Function calling](https://aistudio.google.com/docs/function-calling.md)
- [Thought signatures](https://aistudio.google.com/docs/thought-signatures.md)
- [Listar modelos](https://aistudio.google.com/api-reference/models/list-models.md)
- [Schema](https://docs.cloud.google.com/gemini-enterprise-agent-platform/reference/rest/v1/Schema)

## 9. Decisiones cerradas en el corte 0

- **`v1`**, no `v1beta`. Misma paridad de campos y es la versión estable.
- **`generation_config` sin `temperature`, `topP` ni `topK`**: la API no los declara y Google pide
  quitarlos para Gemini 4 y 3.6+. Viajan `seed`, `stop_sequences`, `max_output_tokens`,
  `thinking_level`, `thinking_summaries` y `tool_choice`, solo si el operador los declara.
- **`function_result` como bloque de texto** (`result: [{ type: "text", text }]`): es lo que muestra
  la guía oficial y evita inventar un `Struct` a partir de un string.
- **`call_id` obligatorio** en el resultado: la API lo exige para emparejar la llamada y el
  transcript ya lo tiene. Un mensaje `tool` sin id falla cerrado antes de salir.
- **Sobre de replay solo con pasos `thought`**: el resto se reconstruye desde el transcript.
- **Dialecto retirado como centinela**: falla al resolver la ruta con el mensaje que dice qué
  cambiar; el kernel no aprende nada nuevo.

El cambio se commitea con los cortes 0–3 verificados por fixtures oficiales; el smoke real del
corte 4 queda pendiente de credencial y lo corre el operador.

