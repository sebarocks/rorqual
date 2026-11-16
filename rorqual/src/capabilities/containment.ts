/**
 * Contrato de modos de ejecución y reporte de contención (M3).
 *
 * Separa dos cosas que antes iban juntas: **qué permite** una sesión (`read-only`,
 * `workspace-write`, `full`) y **cuánto puede aplicar** el runtime (`full`, `partial`, `none`).
 * Ninguna de las dos es la aprobación: autorizar una operación no la aísla.
 *
 * El reporte lo publica el **store de sesiones**, no la composición: el modo y el backend son
 * opciones de la sesión, y el árbol siempre tiene el servicio `containment`. Así el fallo es cerrado
 * por construcción: una sesión `read-only` o `workspace-write` sin un backend que la aplique **no se
 * crea**, en vez de montarse sin reporte y dejar que el `shell` la trate como `full`.
 *
 * Sin backend, solo `full` es aplicable y reporta `none`: es el comportamiento histórico y el
 * reporte lo hace visible. Un backend declara qué modos cubre; el entrypoint es quien pasa, además,
 * los puertos que los aplican (un `CommandRunner` que envuelve el comando, un filesystem acotado).
 * El harness no finge esa parte.
 *
 * `read-only` no lanza procesos: sin un sandbox no se puede saber si un comando solo lee, así que
 * la interpretación conservadora es no ejecutarlo. La contención de escritura y de proceso es
 * trabajo de plataforma (**P9.3**); la postura de [`confianza.md`](../../docs/confianza.md) explica
 * que hoy la contención real es el contenedor.
 */
import type { Component } from "@stroma/core"
import type {
  ContainmentEnforcement,
  ContainmentService,
  ExecutionMode,
  SandboxBackend,
} from "../contracts.ts"

/**
 * Publica un reporte de contención ya resuelto.
 *
 * El store lo monta en el árbol de cada sesión —el modo se validó antes de crear la sesión— y un
 * árbol derivado monta el mismo valor para que su `fs` y su `shell` lean la frontera heredada
 * (M11.2). No valida: la validación es de `resolveContainment`, en el alta.
 */
export function containmentProvider(containment: ContainmentService): Component {
  return {
    inject: [],
    provide: ["containment"],
    apply: async function* (ctx) {
      yield ctx.provide("containment", containment)
    },
  }
}

/** Valida un modo de ejecución. Lo usan el store y el alta de sesión del transporte. */
export function readExecutionMode(value: unknown): ExecutionMode {
  if (value === "read-only" || value === "workspace-write" || value === "full") return value
  throw new TypeError(`Unknown execution mode: ${describe(value)}`)
}

/**
 * Resuelve el reporte de contención de un modo.
 *
 * `undefined` significa «no disponible» y el store falla cerrado. Un backend que responde `none`
 * para un modo que promete contención no cuenta como backend: está diciendo que no la aplica. Sin
 * backend, `full` es el único modo y reporta `none`.
 */
export function resolveContainment(
  mode: ExecutionMode,
  backend: SandboxBackend | undefined,
): ContainmentService | undefined {
  if (backend !== undefined) {
    if (
      typeof backend.name !== "string" || backend.name.length === 0 ||
      typeof backend.enforcement !== "function"
    ) {
      throw new TypeError("a sandbox backend requires a name and an enforcement(mode) function")
    }
  }
  const enforcement = enforcementFor(mode, backend)
  if (enforcement === undefined) return undefined
  return Object.freeze({
    mode,
    enforcement,
    backend: backend?.name ?? "none",
  })
}

/** Grado que aplica el backend; `undefined` si el modo no está disponible. */
function enforcementFor(
  mode: ExecutionMode,
  backend: SandboxBackend | undefined,
): ContainmentEnforcement | undefined {
  if (backend === undefined) return mode === "full" ? "none" : undefined
  const enforcement = backend.enforcement(mode)
  if (enforcement !== "full" && enforcement !== "partial" && enforcement !== "none") {
    return undefined
  }
  if (mode !== "full" && enforcement === "none") return undefined
  return enforcement
}

/** Describe un valor inesperado sin depender de su `toString`. */
function describe(value: unknown): string {
  if (typeof value === "string") return JSON.stringify(value)
  if (value === null) return "null"
  if (typeof value === "object") return Array.isArray(value) ? "an array" : "an object"
  if (typeof value === "function") return "a function"
  return String(value)
}
