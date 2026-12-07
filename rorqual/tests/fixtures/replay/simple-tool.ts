/**
 * Fixture de replay: una tool simple.
 *
 * Es el `.jsonl` de una sesión real —cabecera, entradas del árbol y nada más— y hace de guion y de
 * golden a la vez: el modelo devuelve la respuesta `assistant` grabada y el loop tiene que reescribir
 * el archivo entero, resultado de tool incluido. Los ids de entrada son deterministas porque el
 * replay inyecta su generador (`e1`, `e2`, …), así que el golden también congela la forma del árbol.
 *
 * Se guarda como texto en un módulo, y no como archivo suelto, para que el replay no dependa de
 * `--allow-read` ni de APIs de host: la suite corre igual en Deno, Node y Bun.
 */
export const SIMPLE_TOOL = String
  .raw`{"type":"session","v":1,"id":"9b2f4c1a-6d3e-4f7a-8c5b-0e1d2a3b4c5d","createdAt":"2026-10-24T14:31:52.104Z","mode":"full","model":{"provider":"replay","model":"replay"}}
{"type":"message","id":"e1","parentId":null,"message":{"role":"user","content":"sum 2 and 3"}}
{"type":"message","id":"e2","parentId":"e1","message":{"role":"assistant","content":"","toolCalls":[{"id":"call-1","name":"add","input":{"a":2,"b":3}}]}}
{"type":"message","id":"e3","parentId":"e2","message":{"role":"tool","name":"add","toolCallId":"call-1","content":"5","toolResult":5}}
{"type":"message","id":"e4","parentId":"e3","message":{"role":"assistant","content":"5"}}
`
