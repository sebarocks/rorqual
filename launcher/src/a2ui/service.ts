/**
 * Servicio de superficies de la composición `a2ui` (corte 4, D295).
 *
 * El host mantiene su propio store de superficies —el que valida los lotes de `render_ui`— y lo
 * reconstruye del historial al montar la sesión. El transporte no puede leerlo directamente: el
 * árbol de la sesión es privado del store, así que la composición publica esta lectura mínima y la
 * ruta de acciones resuelve contra ella, no contra el payload del cliente.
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

/** Lectura de las superficies vivas de la sesión. */
export interface A2uiSurfaces {
  /** Acción del componente `componentId` de `surfaceId`; `undefined` si la superficie o el id no existen. */
  actionOf(surfaceId: string, componentId: string): A2uiActionRef | undefined
}

declare module "@stroma/core" {
  interface Services {
    /** Superficies A2UI vivas de la sesión (D295). */
    a2ui: A2uiSurfaces
  }
}
