/**
 * Cliente de la composición `web-a2ui`: comprueba que el catálogo se sirve y compila.
 *
 * No es el renderer todavía; el corte 2 monta el modo y su cliente. El catálogo es el mismo
 * documento que valida el host, servido en `/a2ui/catalog.json`.
 */
import { compileCatalog } from "/a2ui/lib/a2ui/catalog.js"

const status = document.querySelector("#status")
const facts = document.querySelector("#facts")
const components = document.querySelector("#components")
const error = document.querySelector("#error")

try {
  const response = await fetch("/a2ui/catalog.json", { headers: { accept: "application/json" } })
  if (!response.ok) throw new Error(`catálogo: HTTP ${response.status}`)
  const catalog = compileCatalog(await response.json())

  status.textContent = `catálogo ${catalog.protocolVersion}`
  status.dataset.tone = "ok"

  const rows = [
    ["catálogo", catalog.id],
    ["componentes", String(catalog.components.size)],
    ["funciones", String(catalog.functions.size)],
  ]
  facts.replaceChildren(
    ...rows.flatMap(([label, value]) => {
      const dt = document.createElement("dt")
      dt.textContent = label
      const dd = document.createElement("dd")
      dd.textContent = value
      return [dt, dd]
    }),
  )
  components.replaceChildren(
    ...[...catalog.components.keys()].map((name) => {
      const item = document.createElement("li")
      item.textContent = name
      return item
    }),
  )
} catch (cause) {
  status.textContent = "error"
  status.dataset.tone = "bad"
  error.hidden = false
  error.textContent = cause instanceof Error ? cause.message : String(cause)
}
