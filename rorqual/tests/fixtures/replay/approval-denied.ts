/**
 * Fixture de replay: una tool con aprobación denegada.
 *
 * La decisión humana no está en el `.jsonl` —hoy solo se publica por el bus, que es exactamente la
 * brecha que cierra M4—, así que el escenario la declara. El resultado `tool` grabado es el que el
 * loop escribe cuando la autorización falla cerrada: el run sigue y el modelo ve el motivo.
 *
 * Se guarda como texto en un módulo por la misma razón que `simple-tool.ts`: sin disco ni permisos.
 */
export const APPROVAL_DENIED = String
  .raw`{"type":"session","v":2,"id":"3f8c1d2e-9a4b-4c6d-8e0f-1a2b3c4d5e6f","createdAt":"2026-10-24T14:32:07.481Z"}
{"type":"message","id":"e1","parentId":null,"message":{"role":"user","content":"clean the temp directory"}}
{"type":"message","id":"e2","parentId":"e1","message":{"role":"assistant","content":"","toolCalls":[{"id":"call-1","name":"run_command","input":{"command":"rm -rf /tmp/scratch"}}]}}
{"type":"message","id":"e3","parentId":"e2","message":{"role":"tool","name":"run_command","toolCallId":"call-1","content":"{\"error\":\"Tool \\\"run_command\\\" was not authorized: denied: user denied the command\"}"}}
{"type":"message","id":"e4","parentId":"e3","message":{"role":"assistant","content":"I did not run it: the request was denied."}}
`
