/**
 * Puerto de terminal para los modos que conversan con el host.
 *
 * `repl` solo necesita líneas; un modo one-shot necesita además saber si la entrada es interactiva,
 * el ancho para componer la respuesta y unos hechos del host ya filtrados. El puerto separa esas
 * responsabilidades del lanzador: este no lee `stdin`, `stdout` ni el entorno del proceso.
 *
 * `facts` no es un volcado de entorno. El host decide qué nombres conoce y devuelve solo esos; el
 * modo no puede pedir `PATH`, `HOME` o `USER` y recibirlos por accidente.
 */
export interface TerminalPort {
  /** `true` si la entrada y la salida son un terminal interactivo. */
  readonly interactive: boolean
  /** Ancho en columnas, si el host lo conoce. */
  readonly columns?: number
  /** Hechos permitidos y ya saneados; las claves ausentes no se incluyen. */
  facts(names: readonly string[]): Readonly<Record<string, string>>
  /**
   * Escribe el prompt si el terminal es interactivo y lee una línea.
   *
   * Devuelve `undefined` en EOF o al abortar: cancelar no es un error del modo.
   */
  ask(prompt: string, signal: AbortSignal): Promise<string | undefined>
}
