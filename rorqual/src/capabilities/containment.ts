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
 * reporte lo hace visible. Un backend declara qué modos cubre y **envuelve** el `argv` de cada
 * proceso (`confine`); el `CommandRunner` sigue siendo el puerto de ejecución y el filesystem
 * acotado sigue siendo del entrypoint. El harness no finge esa parte.
 *
 * El servicio publicado lleva el punto de enforcement —`confine` y las firmas de denegación— y no
 * solo el reporte, para que el `shell` no dependa de un puerto de plataforma y para que el fallo sea
 * cerrado de punta a punta: sin backend no hay `confine` que envuelva ni firmas que clasifiquen, y
 * `full` no se envuelve aunque el plugin sepa hacerlo.
 *
 * `read-only` no lanza procesos: sin un sandbox no se puede saber si un comando solo lee, así que
 * la interpretación conservadora es no ejecutarlo. La contención de escritura de procesos es
 * trabajo de plataforma (**P9.3**); la postura de [`confianza.md`](../../dev-docs/confianza.md) explica
 * que la red, las lecturas y los artefactos in-process quedan fuera de esta promesa.
 */
import type { Component } from "@rorqual/stroma"
import type {
  ConfinedCommand,
  ContainmentEnforcement,
  ContainmentReport,
  ContainmentService,
  ExecutionMode,
  SandboxBackend,
  SandboxRequest,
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
 * Proyecta el servicio al reporte serializable.
 *
 * La vista, el HTTP y la CLI publican `{ mode, enforcement, backend }` y nada más: el `confine` y
 * las firmas son enforcement del árbol, no reporte, y un transporte que los serialice enviaría un
 * objeto que el receptor no puede usar. La proyección se hace aquí para que el formato del reporte
 * tenga una sola definición.
 */
export function containmentReport(containment: ContainmentService): ContainmentReport {
  return Object.freeze({
    mode: containment.mode,
    enforcement: containment.enforcement,
    backend: containment.backend,
  })
}

/**
 * Resuelve el reporte de contención de un modo y su punto de enforcement.
 *
 * `undefined` significa «no disponible» y el store falla cerrado. Un backend que responde `none`
 * para un modo que promete contención no cuenta como backend: está diciendo que no la aplica. Sin
 * backend, `full` es el único modo y reporta `none`.
 *
 * El backend se valida aquí, donde se declara: un plugin que no sabe envolver (`confine`) o que
 * declara una firma de denegación vacía —que coincidiría con cualquier `stderr`— es un defecto de la
 * composición y no un modo no disponible. La diferencia importa: el primero se arregla en el
 * despliegue, el segundo pide otro modo. El `argv` que devuelve `confine` se valida también, porque
 * es el único dato del plugin que llega al runner.
 */
export function resolveContainment(
  mode: ExecutionMode,
  backend: SandboxBackend | undefined,
): ContainmentService | undefined {
  if (backend !== undefined) readBackend(backend)
  const enforcement = enforcementFor(mode, backend)
  if (enforcement === undefined) return undefined
  const name = backend?.name ?? "none"
  const denialSignatures: readonly string[] = backend === undefined
    ? Object.freeze([])
    : Object.freeze([...backend.denialSignatures])
  return Object.freeze({
    mode,
    enforcement,
    backend: name,
    denialSignatures,
    confine(spec: SandboxRequest, writableRoots: readonly string[]): ConfinedCommand {
      // `full` llega aquí con `none` —`enforcementFor` no consulta al backend para ese modo— y sin
      // backend no hay nada que aplicar: la identidad es explícita y no depende de lo que devuelva
      // el plugin.
      if (backend === undefined || enforcement === "none") {
        return readConfinedCommand(spec, name)
      }
      return readConfinedCommand(
        backend.confine(spec, { mode, writableRoots: Object.freeze([...writableRoots]) }),
        name,
      )
    },
  })
}

/** Valida un backend en el alta: sin `confine` o sin firmas no es un backend. */
function readBackend(backend: SandboxBackend): void {
  if (typeof backend.name !== "string" || backend.name.length === 0) {
    throw new TypeError("a sandbox backend requires a non-empty name")
  }
  if (typeof backend.enforcement !== "function") {
    throw new TypeError("a sandbox backend requires an enforcement(mode) function")
  }
  if (typeof backend.confine !== "function") {
    throw new TypeError("a sandbox backend requires a confine(spec, policy) function")
  }
  if (!Array.isArray(backend.denialSignatures)) {
    throw new TypeError("a sandbox backend requires denialSignatures to be an array")
  }
  for (const signature of backend.denialSignatures) {
    if (typeof signature !== "string" || signature.length === 0) {
      throw new TypeError("sandbox denial signatures must be non-empty strings")
    }
  }
}

/**
 * Valida el `argv` que va al runner.
 *
 * Un backend devuelve el comando que se ejecuta: un `command` vacío, un argumento que no es cadena o
 * un NUL —que el sistema operativo cortaría, ejecutando algo distinto de lo autorizado— no pueden
 * llegar al puerto. Se copia el `argv` para que el backend no pueda mutar el spec del `shell`
 * después de devolverlo.
 */
function readConfinedCommand(value: unknown, backend: string): ConfinedCommand {
  if (typeof value !== "object" || value === null) {
    throw new TypeError(`sandbox backend "${backend}" did not return a confined command`)
  }
  const { command, args } = value as { readonly command?: unknown; readonly args?: unknown }
  if (typeof command !== "string" || command.length === 0) {
    throw new TypeError(`sandbox backend "${backend}" returned an empty command`)
  }
  if (!Array.isArray(args)) {
    throw new TypeError(`sandbox backend "${backend}" returned no arguments array`)
  }
  const argv: string[] = []
  for (const arg of args as readonly unknown[]) {
    if (typeof arg !== "string") {
      throw new TypeError(`sandbox backend "${backend}" returned a non-string argument`)
    }
    argv.push(arg)
  }
  if (command.includes("\0") || argv.some((arg) => arg.includes("\0"))) {
    throw new TypeError(`sandbox backend "${backend}" returned a NUL byte in the command`)
  }
  return Object.freeze({ command, args: Object.freeze(argv) })
}

/**
 * Grado que aplica el backend; `undefined` si el modo no está disponible.
 *
 * `full` no consulta al backend: su grado es siempre `none` y así el modo histórico no se puede
 * romper desde un plugin que declare otra cosa (D236). Para `read-only` y `workspace-write`, `none`
 * es «no la aplica» y el modo no se monta.
 */
function enforcementFor(
  mode: ExecutionMode,
  backend: SandboxBackend | undefined,
): ContainmentEnforcement | undefined {
  if (mode === "full") return "none"
  if (backend === undefined) return undefined
  const enforcement = backend.enforcement(mode)
  if (enforcement !== "full" && enforcement !== "partial") return undefined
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
