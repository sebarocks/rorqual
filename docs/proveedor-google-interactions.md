# Proveedor Google AI: Interactions en lugar de GenerateContent

| Campo      | Valor                                                                                                                              |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Estado     | **Aprobado.** Corrección directa de una decisión de API tomada sin registro.                                                       |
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
- Replay de `thoughtSignature` y cualquier compatibilidad con GenerateContent.
- Pruebas, comentarios y documentación que describan ese protocolo como el vigente.
- `google-generate-content` deja de ser un valor válido de `providers.json`.

## 3. Diseño

- Endpoint `POST /v1beta/interactions` (o `/v1/interactions`; se decide en el corte 0).
- Modo **stateless** por defecto: `store=false`, historia completa en `input` y transcript
  propiedad del harness.
- Tools: `[{ type: "function", name, description, parameters }]`; el esquema se filtra al
  subconjunto oficial de `Schema`.
- Tool call: paso `function_call` (`id`, `name`, `arguments`). Tool result: paso
  `function_result` (`call_id`, `name`, `result`).
- Streaming: `stream: true`; se traducen `step.delta` de texto y argumentos, y
  `interaction.completed` aporta pasos, estado y uso.
- Uso: `total_input_tokens`, `total_output_tokens`, `total_cached_tokens`,
  `total_thought_tokens`.
- Errores: cuerpo/evento `error` al log del host; nunca al error del run.

## 4. Cortes

| Corte | Entrega                                                                                                    | Aceptación                                                                                   |
| ----- | ---------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| 0     | Cerrar `v1`/`v1beta` y fixtures oficiales: texto, stream, tool call, tool result, uso y error.              | Los fixtures cubren los campos que lee el dialecto.                                          |
| 1     | `google-interactions` stateless: texto, `complete`, `stream`, sistema, configuración, uso y errores.        | Una ruta Google responde texto y stream con `gemini-4-hydrogen`.                             |
| 2     | Tools: esquema, `function_call`/`function_result`, paralelas, `requires_action` y segundo turno.            | Ciclo llamada → resultado → respuesta completo.                                              |
| 3     | Plantilla `google` en Interactions; borrado de GenerateContent y rechazo del dialecto retirado.            | Una configuración vieja falla con mensaje accionable; `config` no ofrece GenerateContent.     |
| 4     | Smoke real y documentación final.                                                                          | Un operador configura Google desde cero y completa una sesión con tools.                     |

## 5. Configuración

- La plantilla `google` usa `google-interactions`; una ruta sin `dialect` la hereda.
- `dialect: "google-generate-content"` falla cerrado al cargar `providers.json`.
- No hay migración de archivo ni versión nueva.
- Una sesión con un ciclo de tools de GenerateContent en curso debe abrirse de nuevo; el texto
  existente puede continuar.

## 6. Pruebas

- Fixtures oficiales para texto, stream, tools, uso y error.
- Stateless: la petición lleva `store=false`, sin `previous_interaction_id`, con la historia en
  `input`.
- Migración: ruta sin dialecto → Interactions; dialecto viejo → error; ninguna prueba de
  GenerateContent.
- Smoke real opt-in con `gemini-4-hydrogen`, texto, stream y tools.

## 7. Riesgos

- Elegir `v1` o `v1beta` según paridad de campos; se cierra en el corte 0.
- Confirmar la forma exacta de `Step` y de los eventos SSE con fixtures.
- Confirmar en stateless qué pasos de pensamiento o firma deben devolverse.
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

No se commitea hasta que el corte 1 funcione con una llamada real.

