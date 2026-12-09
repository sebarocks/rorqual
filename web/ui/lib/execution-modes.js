/**
 * Presentación de los modos de ejecución, compartida por los clientes `web-basic` y `web-a2ui`.
 *
 * El texto es parte de la promesa: `read-only` no ejecuta procesos (no es «shell de solo lectura»)
 * y `full` no es «sin límites»: el fs sigue acotado al workspace y la aprobación sigue activa.
 * Vive aquí y no en cada `app.js` porque los dos clientes ofrecen el mismo selector y una copia
 * divergente convertiría el mismo modo en dos promesas distintas.
 */

/** @type {Readonly<Record<string, { label: string, help: string }>>} */
export const MODE_TEXT = Object.freeze({
  "read-only": {
    label: "Solo lectura",
    help: "No escribe archivos ni ejecuta procesos. La red sigue disponible: no es una jaula.",
  },
  "workspace-write": {
    label: "Escritura en el workspace",
    help: "Los procesos corren aislados y solo escriben dentro del workspace.",
  },
  "full": {
    label: "Acceso total (sin sandbox)",
    // La frase habla de la contención, no de la aprobación: la aprobación es otra puerta y una
    // composición puede nacer en modo automático (D309), así que prometer aquí que «pregunta» sería
    // mentir en ese cliente. El modo de autorización lo dice la cabecera de la sesión.
    help:
      "Sin aislamiento de procesos: corren con los permisos del harness. El fs sigue acotado al workspace.",
  },
})

/** @param {string} mode */
export function modeLabel(mode) {
  return MODE_TEXT[mode]?.label ?? mode
}

/** @param {string} mode */
export function modeHelp(mode) {
  return MODE_TEXT[mode]?.help ?? "Modo de ejecución del despliegue."
}
