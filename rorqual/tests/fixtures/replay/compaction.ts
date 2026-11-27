/**
 * Fixture de replay: compactación manual entre dos peticiones (M9).
 *
 * El `.jsonl` grabado contiene un intercambio completo, un segundo intercambio y la frontera
 * `compaction` que resume el primero conservando el segundo. El escenario monta el mismo prompt, el
 * medidor y el backend con un sumidero fijo; el golden comprueba que el corte, el resumen y el
 * registro durable se reescriben igual, sin depender de un LLM real.
 */
export const COMPACTION = String
  .raw`{"type":"session","v":7,"id":"51d8a4c2-7e3b-4a09-8f61-2c4d5e6a7b8c","createdAt":"2026-11-04T11:02:18.442Z","mode":"full","model":{"provider":"replay","model":"replay"}}
{"type":"message","id":"e1","parentId":null,"message":{"role":"system","content":"","sections":{"identity":"Base."}}}
{"type":"message","id":"e2","parentId":"e1","message":{"role":"user","content":"uno"}}
{"type":"message","id":"e3","parentId":"e2","message":{"role":"assistant","content":"a"}}
{"type":"message","id":"e4","parentId":"e3","message":{"role":"user","content":"dos"}}
{"type":"message","id":"e5","parentId":"e4","message":{"role":"assistant","content":"b"}}
{"type":"compaction","id":"e6","parentId":"e5","summary":"resumen fijo","firstKeptEntryId":"e4","tokensBefore":8}
`
