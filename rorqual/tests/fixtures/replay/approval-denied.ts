/**
 * Fixture de replay: una tool con aprobación denegada.
 *
 * La decisión viaja en el registro `approval` del `.jsonl` (M4a), pero durante el replay hay que
 * contestar la solicitud viva: el escenario declara el mismo desenlace y el golden comprueba que el
 * registro resultante coincide. El resultado `tool` grabado es el que el loop escribe cuando la
 * autorización falla cerrada: el run sigue y el modelo ve el motivo.
 *
 * Se guarda como texto en un módulo por la misma razón que `simple-tool.ts`: sin disco ni permisos.
 */
export const APPROVAL_DENIED = String
  .raw`{"type":"session","v":7,"id":"3f8c1d2e-9a4b-4c6d-8e0f-1a2b3c4d5e6f","createdAt":"2026-10-24T14:32:07.481Z","mode":"full","model":{"provider":"replay","model":"replay"}}
{"type":"message","id":"e1","parentId":null,"message":{"role":"user","content":"clean the temp directory"}}
{"type":"message","id":"e2","parentId":"e1","message":{"role":"assistant","content":"","toolCalls":[{"id":"call-1","name":"run_command","input":{"command":"rm -rf /tmp/scratch"}}]}}
{"type":"approval","id":"e3","parentId":"e2","approval":{"approvalId":"approval-1","kind":"shell","tool":"run_command","summary":"Run rm -rf /tmp/scratch","outcome":"denied","reason":"user denied the command","inputDigest":"e795d9253ba6d0091922d34fcb9eb46b4071e623709e54b25a8b4180c70933bb","decidedBy":"client"}}
{"type":"message","id":"e4","parentId":"e3","message":{"role":"tool","name":"run_command","toolCallId":"call-1","content":"{\"error\":\"Tool \\\"run_command\\\" was not authorized: denied: user denied the command\"}"}}
{"type":"message","id":"e5","parentId":"e4","message":{"role":"assistant","content":"I did not run it: the request was denied."}}
`
