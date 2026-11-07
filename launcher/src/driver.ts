/**
 * Driver basado en señal, compartido por los arneses.
 *
 * Arranca el bucle del modo si existe y espera a que termine o a que la señal del host aborte. El
 * lanzador no registra señales: el arnés traduce su host a un `AbortSignal`.
 */
import type { Driver } from "./contracts.ts"

/** Espera al cierre del modo o de la señal; lo que ocurra primero. */
export const signalDriver: Driver = async (handle, signal) => {
  if (signal.aborted) return
  if (handle.start === undefined) {
    await waitForSignal(signal)
    return
  }
  await Promise.race([handle.start(), waitForSignal(signal)])
}

function waitForSignal(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve()
  return new Promise((resolve) => {
    signal.addEventListener("abort", () => resolve(), { once: true })
  })
}
