/**
 * Política de observación de `fs`, como plugin (D243).
 *
 * La capacidad publica lo que observa con `fs/observed` y pregunta la intención de cada mutación por
 * los waterfalls `fs/write-intent` y `fs/edit-intent`. Esta política mantiene el **mapa por sesión**
 * que antes vivía dentro de la capacidad y aplica la regla de siempre:
 *
 * - crear un archivo nuevo no exige lectura previa;
 * - escribir sobre uno existente exige haberlo leído, y una ausencia observada bloquea el archivo que
 *   apareció después;
 * - editar exige una observación `present`.
 *
 * Para editar, la política decide permitir o rechazar pero **no aporta la versión**: la base de la
 * edición es la lectura de la misma llamada, que es la que produce el diff aprobado (D260). La
 * comparación de la versión observada la hace el backend bajo su lock, no esta política.
 *
 * El mapa es del componente y el componente vive en el árbol de una sesión, con su bus de hooks
 * acotado (D86): dos sesiones no se ven. Sin política montada, la capacidad falla cerrada; el fallo
 * es en la llamada y no en el montaje, como en `approval`.
 */
import type { Component } from "@rorqual/stroma"
import type {
  FsEditIntentRequest,
  FsIntentDecision,
  FsObservation,
  FsWriteIntent,
  FsWriteIntentRequest,
} from "../contracts.ts"

/**
 * Publica la política de observación estándar.
 *
 * Registra los tres hooks del ámbito de la sesión y no ofrece servicio ni tool: sustituirla es
 * montar otro componente que decida en los mismos waterfalls. Descargarla deja la escritura cerrada.
 */
export function fsObservationPolicy(): Component {
  return {
    inject: ["events"],
    provide: [],
    apply: async function* (ctx) {
      // Una observación por destino: la clave es el `targetKey` opaco que produce el backend, así
      // que la política no interpreta rutas ni comparte el mapa con otra sesión.
      const observed = new Map<string, FsObservation>()
      yield ctx.events.on("fs/observed", (event) => {
        observed.set(event.target.targetKey, event.observation)
      })
      yield ctx.events.on("fs/write-intent", (request) => decideWrite(observed, request))
      yield ctx.events.on("fs/edit-intent", (request) => decideEdit(observed, request))
    },
  }
}

/** Decide la intención de una escritura de texto a partir de lo observado. */
function decideWrite(
  observed: ReadonlyMap<string, FsObservation>,
  request: FsWriteIntentRequest,
): FsWriteIntentRequest {
  const observation = observed.get(request.target.targetKey)
  if (request.operation === "create") {
    // Una observación `present` significa que el archivo estaba y ya no está: el modelo no debe
    // crear encima sin releer, porque el `stat` de la capacidad y su lectura no coinciden.
    if (observation?.kind === "present") {
      return refuse(
        request,
        "conflict",
        `The file disappeared after it was read: ${request.target.displayPath}. Read the directory, then retry.`,
      )
    }
    // Crear no exige lectura previa: no hay nada que pisar y el backend revalida `createIfAbsent`.
    return allow(request, { kind: "createIfAbsent" })
  }
  if (observation === undefined) {
    return refuse(
      request,
      "conflict",
      `The file was not read in this session before writing: ${request.target.displayPath}`,
    )
  }
  if (observation.kind === "absent") {
    return refuse(
      request,
      "conflict",
      `The file appeared after it was observed absent: ${request.target.displayPath}. Read the file, then retry.`,
    )
  }
  return allow(request, { kind: "replaceIfVersion", version: observation.version })
}

/** Decide si una edición puede ocurrir; la versión la fija el servicio (D260). */
function decideEdit(
  observed: ReadonlyMap<string, FsObservation>,
  request: FsEditIntentRequest,
): FsEditIntentRequest {
  const observation = observed.get(request.target.targetKey)
  if (observation?.kind !== "present") {
    return refuse(
      request,
      "conflict",
      `The file was not read in this session before editing: ${request.target.displayPath}`,
    )
  }
  // La intención viaja por el contrato, pero el servicio la sustituye por la lectura de la llamada
  // (D260): lo que decide esta política es el permiso, no la base de la comparación.
  return allow(request, { kind: "replaceIfVersion", version: observation.version })
}

/** Copia la petición con una decisión de permiso. */
function allow<T extends FsWriteIntentRequest | FsEditIntentRequest>(
  request: T,
  intent: FsWriteIntent,
): T {
  const decision: FsIntentDecision = { outcome: "allow", intent }
  return { ...request, decision }
}

/** Copia la petición con un rechazo tipado y su motivo. */
function refuse<T extends FsWriteIntentRequest | FsEditIntentRequest>(
  request: T,
  code: "conflict" | "permission_denied",
  reason: string,
): T {
  const decision: FsIntentDecision = { outcome: "refuse", code, reason }
  return { ...request, decision }
}
