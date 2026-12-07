/**
 * Servicio de superficies de la composición `a2ui` (corte 4, D295; corte 5, D296).
 *
 * El host mantiene su propio store de superficies —el que valida los lotes de `render_ui`— y lo
 * reconstruye del historial al montar la sesión. El transporte no puede leerlo directamente: el
 * árbol de la sesión es privado del store, así que la composición publica esta lectura mínima y la
 * ruta de acciones resuelve contra ella, no contra el payload del cliente.
 *
 * El corte 5 añade las dos lecturas del congelado: `snapshot` valida la superficie congelada que
 * manda el cliente con una acción antes de que el host la escriba en el transcript, y `snapshotOf`
 * devuelve el último snapshot persistido de una superficie para `read_ui` (el reenvío `@ui:` del
 * cliente queda diferido).
 *
 * La clave `a2ui` se declara aquí con la ampliación que Stroma prevé para las service keys de la
 * aplicación; el arnés no la conoce y no la necesita.
 */

/** Acción declarada por un componente vivo de una superficie. */
export interface A2uiActionRef {
  /** `action.event.name` o `action.functionCall["@call"]`, según la vía. */
  readonly name: string
  /** `event` abre camino al host; `functionCall` se resuelve en el renderer. */
  readonly via: "event" | "functionCall"
}

/** Superficie congelada tal como se persistió en el mensaje `user` de su turno. */
export interface A2uiSnapshot {
  readonly surfaceId: string
  readonly catalogId: string
  readonly tree: readonly unknown[]
  readonly dataModel: unknown
  readonly frozenBy: {
    readonly via: "event" | "functionCall"
    readonly name: string
    readonly componentId: string
  }
}

/** Error estándar de A2UI: código, `path` y motivo legible. */
export interface A2uiSnapshotError {
  readonly code: string
  readonly path: string
  readonly message: string
}

/** Lectura de las superficies vivas y de sus snapshots congelados. */
export interface A2uiSurfaces {
  /** Acción del componente `componentId` de `surfaceId`; `undefined` si la superficie o el id no existen. */
  actionOf(surfaceId: string, componentId: string): A2uiActionRef | undefined
  /**
   * Valida una superficie congelada contra el catálogo y el presupuesto del store.
   *
   * No mira el historial: es lo que el cliente acaba de capturar, y el host la acepta o la rechaza
   * por su forma y su catálogo antes de abrir el turno que la guarda.
   */
  snapshot(value: unknown):
    | { readonly ok: true; readonly snapshot: A2uiSnapshot }
    | { readonly ok: false; readonly error: A2uiSnapshotError }
  /**
   * Último snapshot persistido de `surfaceId`, si alguno.
   *
   * Es la lectura por id de `read_ui`: el snapshot es canónico y sobrevive a la recarga, mientras
   * que la superficie viva del store puede haber sido rechazada o no existir en esta vida.
   */
  snapshotOf(surfaceId: string): A2uiSnapshot | undefined
}

declare module "@rorqual/stroma" {
  interface Services {
    /** Superficies A2UI vivas de la sesión (D295, D296). */
    a2ui: A2uiSurfaces
  }
}
