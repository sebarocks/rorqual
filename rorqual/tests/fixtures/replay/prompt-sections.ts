/**
 * Fixture de replay: prompt con secciones y contexto durable (M8).
 *
 * Es el `.jsonl` de una sesión real con el formato de M8: el primer mensaje `system` declara las
 * secciones del prompt, y un contexto durable (`source`) viaja como mensaje `user` antes del input.
 * El escenario de replay monta los mismos componentes con contenido fijo, así que el golden
 * comprueba que el loop reescribe el archivo entero sin duplicar el prompt.
 *
 * Se guarda como texto en un módulo, igual que los fixtures de M7, para que el replay no dependa de
 * `--allow-read` ni de APIs de host.
 */
export const PROMPT_SECTIONS = String
  .raw`{"type":"session","v":1,"id":"7c1e9a3b-2f4d-4e6a-9b8c-0d1e2f3a4b5c","createdAt":"2026-11-04T09:12:44.318Z","mode":"full","model":{"provider":"replay","model":"replay"}}
{"type":"message","id":"e1","parentId":null,"message":{"role":"system","content":"","sections":{"identity":"Eres un agente de replay."}}}
{"type":"message","id":"e2","parentId":"e1","message":{"role":"user","content":"clock: fixed","source":"clock"}}
{"type":"message","id":"e3","parentId":"e2","message":{"role":"user","content":"hola"}}
{"type":"message","id":"e4","parentId":"e3","message":{"role":"assistant","content":"hola desde el fixture","usage":{"input":12,"output":3}}}
`
