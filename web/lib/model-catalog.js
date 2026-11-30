/**
 * Modelos agregados a mano por proveedor (M19).
 *
 * El catálogo del servidor se sigue cargando, pero la interfaz no lo vuelca en un `<select>`: sería
 * una lista enorme, sobre todo en OpenRouter. La persona agrega los ids que le interesan y la lista
 * corta vive en el navegador (`localStorage`), no en la sesión ni en el servidor.
 *
 * La validación es de cliente y usa el catálogo ya cargado: un id que no está en la ruta se rechaza
 * antes de crear la sesión. Una ruta sin catálogo —`openai-compatible`, por ejemplo— acepta
 * cualquier id, porque el servidor también lo resuelve como opaco. La decisión final sigue siendo
 * del servidor: `POST /sessions` valida otra vez.
 *
 * Este módulo es puro: no toca el DOM ni `localStorage`. El shell le pasa el texto y la lista de
 * proveedores, y él devuelve el siguiente estado o el error.
 */

/** Clave de `localStorage`; la versión permite migrar el formato sin adivinar. */
export const MODEL_STORAGE_KEY = "rorqual.models.v1"

/**
 * @typedef {Readonly<Record<string, readonly string[]>>} AddedModels
 */

/**
 * Lee el JSON guardado y lo normaliza.
 *
 * Un valor ilegible, una clave que no es un arreglo o un id vacío se descartan en vez de romper el
 * diálogo: el almacenamiento del navegador es de quien lo usa y puede venir de una versión anterior.
 *
 * @param {string | null | undefined} raw
 * @returns {AddedModels}
 */
export function parseAddedModels(raw) {
  if (typeof raw !== "string" || raw.trim() === "") return {}
  let value
  try {
    value = JSON.parse(raw)
  } catch {
    return {}
  }
  if (!isRecord(value)) return {}
  const added = {}
  for (const [provider, models] of Object.entries(value)) {
    if (typeof provider !== "string" || provider === "" || !Array.isArray(models)) continue
    const clean = uniqueModels(models)
    if (clean.length > 0) added[provider] = clean
  }
  return added
}

/**
 * Serializa el estado para `localStorage`.
 *
 * Ordena las rutas para que el texto sea estable entre escrituras; los ids conservan el orden en
 * que se agregaron.
 *
 * @param {AddedModels} added
 * @returns {string}
 */
export function serializeAddedModels(added) {
  const out = {}
  for (const provider of Object.keys(added).sort()) {
    const models = uniqueModels(added[provider])
    if (models.length > 0) out[provider] = models
  }
  return JSON.stringify(out)
}

/**
 * Modelos agregados de una ruta, en el orden en que se agregaron.
 *
 * @param {AddedModels} added
 * @param {string} provider
 * @returns {readonly string[]}
 */
export function modelsFor(added, provider) {
  const models = added[provider]
  return Array.isArray(models) ? models : []
}

/**
 * Agrega un id validándolo contra el catálogo de la ruta.
 *
 * No lanza: devuelve `{ ok: false, error }` con el texto que la tarjeta muestra. Un id repetido no
 * es un error de la operación anterior, pero tampoco se duplica.
 *
 * @param {AddedModels} added
 * @param {string} provider
 * @param {string} id
 * @param {readonly ProviderView[]} providers
 * @returns {{ ok: true, added: AddedModels, model: string } | { ok: false, error: string }}
 */
export function addModel(added, provider, id, providers) {
  const model = typeof id === "string" ? id.trim() : ""
  if (provider === "") return { ok: false, error: "Elige un proveedor antes de agregar un modelo." }
  if (model === "") return { ok: false, error: "Escribe el id del modelo." }
  if (/\s/.test(model)) return { ok: false, error: "El id del modelo no puede tener espacios." }
  const route = providers.find((candidate) => candidate.route === provider)
  if (route === undefined) return { ok: false, error: `Proveedor desconocido: ${provider}.` }
  if (!acceptsModel(route, model)) {
    return { ok: false, error: `El modelo no está en el catálogo de ${provider}.` }
  }
  if (modelsFor(added, provider).includes(model)) {
    return { ok: false, error: "Ese modelo ya está agregado." }
  }
  return {
    ok: true,
    model,
    added: { ...added, [provider]: [...modelsFor(added, provider), model] },
  }
}

/**
 * Quita un id de una ruta; borra la ruta del mapa cuando queda vacía.
 *
 * @param {AddedModels} added
 * @param {string} provider
 * @param {string} id
 * @returns {AddedModels}
 */
export function removeModel(added, provider, id) {
  const remaining = modelsFor(added, provider).filter((model) => model !== id)
  const next = { ...added }
  if (remaining.length === 0) delete next[provider]
  else next[provider] = remaining
  return next
}

/**
 * ¿La ruta acepta este id?
 *
 * Con catálogo, el id tiene que ser una de sus entradas. Sin catálogo, la ruta resuelve el string
 * como opaco —el servidor hace lo mismo— y el cliente no puede validarlo.
 *
 * @param {ProviderView} route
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

/**
 * @typedef {{ readonly route: string, readonly dialect: string, readonly models: readonly ModelView[] }} ProviderView
 * @typedef {{ readonly model: string, readonly contextWindow?: number }} ModelView
 */

/** @param {unknown} value @returns {value is Record<string, unknown>} */
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/** @param {readonly unknown[]} models @returns {string[]} */
function uniqueModels(models) {
  const seen = new Set()
  const clean = []
  for (const model of models) {
    if (typeof model !== "string") continue
    const id = model.trim()
    if (id === "" || /\s/.test(id) || seen.has(id)) continue
    seen.add(id)
    clean.push(id)
  }
  return clean
}
