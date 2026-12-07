/**
 * Auditoría del transporte de proveedores en los tres hosts (D280, D303).
 *
 * El transporte no imprime por sí solo: el kernel recibe un sumidero y el host decide si existe. La
 * línea —ruta, origen, modelo y estado, nunca el cuerpo— sirve para diagnosticar problemas de API,
 * pero en `repl`, `ask`, `serve` y las superficies web compite con la conversación, así que el
 * despliegue la apaga salvo que el operador la pida con `--verbose`.
 */
import type { TransportAudit } from "@rorqual/harness"

/**
 * Sumidero de la línea de auditoría, o `undefined` si el arranque no la pidió.
 *
 * Con `undefined` el kernel no escribe nada: el diagnóstico es opt-in y la salida normal del modo
 * no gana una línea por petición.
 */
export function llmAudit(
  enabled: boolean,
): ((line: TransportAudit) => void) | undefined {
  if (!enabled) return undefined
  return (line) => {
    console.error(
      `llm: ruta=${line.route} origen=${line.origin}${
        line.model === undefined ? "" : ` modelo=${line.model}`
      } estado=${line.status}`,
    )
  }
}
