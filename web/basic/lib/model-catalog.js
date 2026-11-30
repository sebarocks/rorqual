/**
 * Catálogo de modelos y modelo elegido para las sesiones nuevas (M19, D297).
 *
 * `GET /models` publica cada ruta con su dialecto, su procedencia y el catálogo que ese despliegue
 * ya cargó: la interfaz no inventa ids ni consulta la red por su cuenta. Ajustes lista ese catálogo
 * —filtrable— para la ruta elegida y guarda la ref en `localStorage`, no en el servidor.
 *
 * La validación es de cliente y usa el catálogo ya cargado: un id que no está en la ruta se rechaza
 * antes de crear la sesión. Una ruta sin catálogo —`openai-compatible`, por ejemplo— acepta
 * cualquier id, porque el servidor también lo resuelve como opaco. La decisión final sigue siendo
 * del servidor: `POST /sessions` valida otra vez.
 *
 * Este módulo es puro: no toca el DOM ni `localStorage`. El shell le pasa el texto guardado y el
 * catálogo, y él devuelve la ref normalizada o la lista filtrada.
 */

/** Clave de `localStorage`; la versión permite migrar el formato sin adivinar. */
export const MODEL_CHOICE_KEY = "rorqual.model.v1"

/** @typedef {{ readonly provider: string, readonly model: string }} ModelChoice */
/** @typedef {{ readonly route: string, readonly dialect: string, readonly source?: string, readonly models: readonly ModelView[] }} ProviderView */
/** @typedef {{ readonly provider: string, readonly model: string, readonly contextWindow?: number }} ModelView */

/**
 * Normaliza una ref de modelo.
 *
 * Acepta la forma que publica `GET /models` (`{ provider, model }`) y descarta cualquier otra. Los
 * ids con espacios no son válidos: el catálogo tampoco los publica y el servidor los rechazaría.
 *
 * @param {unknown} value
 * @returns {ModelChoice | undefined}
 */
export function modelChoice(value) {
  if (!isRecord(value)) return undefined
  const provider = typeof value.provider === "string" ? value.provider.trim() : ""
  const model = typeof value.model === "string" ? value.model.trim() : ""
  if (provider === "" || model === "" || /\s/.test(model)) return undefined
  return { provider, model }
}

/**
 * Lee la ref guardada en `localStorage`.
 *
 * Un valor ilegible o incompleto se descarta en vez de romper Ajustes: el almacenamiento del
 * navegador es de quien lo usa y puede venir de otra versión.
 *
 * @param {string | null | undefined} raw
 * @returns {ModelChoice | undefined}
 */
export function parseModelChoice(raw) {
  if (typeof raw !== "string" || raw.trim() === "") return undefined
  let value
  try {
    value = JSON.parse(raw)
  } catch {
    return undefined
  }
  return modelChoice(value)
}

/**
 * Serializa la ref para `localStorage`; `""` significa «sin modelo explícito».
 *
 * @param {ModelChoice | undefined} choice
 * @returns {string}
 */
export function serializeModelChoice(choice) {
  if (choice === undefined) return ""
  return JSON.stringify({ provider: choice.provider, model: choice.model })
}

/**
 * Contrata la ref guardada contra el catálogo vigente.
 *
 * Una ruta que ya no existe o un id que salió del catálogo dejan la ref en `undefined`: Ajustes cae
 * al predeterminado del despliegue en vez de mandar un alta que el servidor rechazaría.
 *
 * @param {ModelChoice | undefined} choice
 * @param {readonly ProviderView[]} providers
 * @returns {ModelChoice | undefined}
 */
export function resolveModelChoice(choice, providers) {
  if (choice === undefined) return undefined
  const route = providers.find((candidate) => candidate.route === choice.provider)
  if (route === undefined || !acceptsModel(route, choice.model)) return undefined
  return choice
}

/**
 * Catálogo de una ruta, en el orden que publica el servidor.
 *
 * @param {readonly ProviderView[]} providers
 * @param {string} route
 * @returns {readonly ModelView[]}
 */
export function providerModels(providers, route) {
  return providers.find((candidate) => candidate.route === route)?.models ?? []
}

/**
 * Filtra por id sin distinguir mayúsculas; un filtro vacío deja la lista intacta.
 *
 * @param {readonly ModelView[]} models
 * @param {string | null | undefined} query
 * @returns {readonly ModelView[]}
 */
export function filterModels(models, query) {
  const needle = typeof query === "string" ? query.trim().toLowerCase() : ""
  if (needle === "") return models
  return models.filter((entry) => entry.model.toLowerCase().includes(needle))
}

/**
 * ¿La ruta acepta este id?
 *
 * Con catálogo, el id tiene que ser una de sus entradas. Sin catálogo, la ruta resuelve el string
 * como opaco —el servidor hace lo mismo— y el cliente no puede validarlo.
 *
 * @param {ProviderView | undefined | null} route
 * @param {string} model
 * @returns {boolean}
 */
export function acceptsModel(route, model) {
  if (route === undefined || route === null) return false
  const models = route.models ?? []
  if (models.length === 0) return true
  return models.some((entry) => entry.model === model)
}

/**
 * Metadata del catálogo para un id, si la ruta la declara.
 *
 * @param {readonly ProviderView[]} providers
 * @param {string} provider
 * @param {string} id
 * @returns {ModelView | undefined}
 */
export function catalogModel(providers, provider, id) {
  const route = providers.find((candidate) => candidate.route === provider)
  return route?.models?.find((entry) => entry.model === id)
}

/** @param {unknown} value @returns {value is Record<string, unknown>} */
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
