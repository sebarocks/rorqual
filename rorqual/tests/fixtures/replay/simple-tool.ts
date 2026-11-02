/**
 * Fixture de replay: una tool simple.
 *
 * Es el `.jsonl` de una sesión real —cabecera, mensajes y nada más— y hace de guion y de golden a la
 * vez: el modelo devuelve la respuesta `assistant` grabada y el loop tiene que reescribir el archivo
 * entero, resultado de tool incluido.
 *
 * Se guarda como texto en un módulo, y no como archivo suelto, para que el replay no dependa de
 * `--allow-read` ni de APIs de host: la suite corre igual en Deno, Node y Bun.
 */
export const SIMPLE_TOOL = String
  .raw`{"type":"session","v":1,"id":"9b2f4c1a-6d3e-4f7a-8c5b-0e1d2a3b4c5d","createdAt":"2026-10-24T14:31:52.104Z"}
{"type":"message","message":{"role":"user","content":"sum 2 and 3"}}
{"type":"message","message":{"role":"assistant","content":"","toolCalls":[{"id":"call-1","name":"add","input":{"a":2,"b":3}}]}}
{"type":"message","message":{"role":"tool","name":"add","toolCallId":"call-1","content":"5"}}
{"type":"message","message":{"role":"assistant","content":"5"}}
`
