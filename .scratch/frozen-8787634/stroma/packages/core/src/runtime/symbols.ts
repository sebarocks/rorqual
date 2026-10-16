/**
 * Clave interna del registro de dependencias del árbol de contextos.
 *
 * Es un símbolo para que el registro no forme parte de la superficie pública del Context ni
 * del acceso mediado. Como toda propiedad, se hereda por la cadena de prototipos, así que
 * cualquier contexto derivado llega al registro del raíz.
 */
export const REGISTRY: unique symbol = Symbol("stroma.registry")

/**
 * Clave interna del bus de eventos del árbol de contextos.
 *
 * Como el registro, es un símbolo para que no forme parte de la superficie pública del Context
 * ni del acceso mediado, y se hereda por la cadena de prototipos.
 */
export const EVENTS: unique symbol = Symbol("stroma.events")
