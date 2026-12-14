/**
 * Botón «Copiar» y cabecera de lenguaje para bloques de código en markdown (`@rorqual/webui`).
 *
 * Mantiene `markdown.js` 100 % puro (solo AST -> nodos sin efectos ni portapapeles) y enriquece
 * los `<pre><code>` ya montados en el contenedor del mensaje con una cabecera y acción de copia.
 */

const DEFAULT_RESET_MS = 1800

/**
 * Extrae el lenguaje saneado de la clase `language-<lang>` de un `<code>`.
 *
 * @param {string | null | undefined} className
 * @returns {string}
 */
export function extractCodeLanguage(className) {
  if (typeof className !== "string") return ""
  const match = /(?:^|\s)language-([A-Za-z0-9_+-]+)/.exec(className)
  return match === null ? "" : match[1]
}

/**
 * Copia texto usando el portapapeles inyectado, `navigator.clipboard` o un respaldo con `textarea`
 * cuando el contexto del navegador no expone la API asíncrona (por ejemplo, HTTP fuera de localhost).
 *
 * @param {string} text
 * @param {{ writeText?: (value: string) => Promise<void> }} [clipboard]
 * @param {Document | undefined} [doc]
 * @returns {Promise<boolean>}
 */
export async function copyCodeText(
  text,
  clipboard = globalThis.navigator?.clipboard,
  doc = globalThis.document,
) {
  if (clipboard !== undefined && typeof clipboard.writeText === "function") {
    try {
      await clipboard.writeText(text)
      return true
    } catch {
      // Sigue al respaldo si hay documento disponible.
    }
  }
  if (doc !== undefined && typeof doc.execCommand === "function" && doc.body !== null) {
    try {
      const area = doc.createElement("textarea")
      area.value = text
      area.setAttribute("readonly", "")
      area.className = "rq-sr-only sr-only"
      doc.body.append(area)
      area.select()
      const copied = doc.execCommand("copy")
      area.remove()
      return copied === true
    } catch {
      return false
    }
  }
  return false
}

/**
 * Envuelve cada `<pre><code>` del contenedor en `.md-code` con cabecera de lenguaje y botón Copiar.
 *
 * Es idempotente: un `<pre>` ya envuelto dentro de `.md-code` no se vuelve a envolver.
 *
 * @param {ParentNode} container
 * @param {{
 *   readonly clipboard?: { writeText?: (value: string) => Promise<void> }
 *   readonly resetMs?: number
 *   readonly schedule?: (fn: () => void, ms: number) => unknown
 *   readonly cancel?: (id: unknown) => void
 * }} [options]
 */
export function enhanceCodeBlocks(container, options = {}) {
  if (container === null || container === undefined) return
  const doc = container.ownerDocument ?? globalThis.document
  if (doc === undefined) return
  const resetMs = options.resetMs ?? DEFAULT_RESET_MS
  const schedule = options.schedule ?? ((fn, ms) => globalThis.setTimeout(fn, ms))
  const cancel = options.cancel ?? ((id) => globalThis.clearTimeout(id))

  const blocks = [...container.querySelectorAll("pre")]
  for (const pre of blocks) {
    if (pre.parentElement?.classList?.contains("md-code")) continue
    const code = pre.querySelector("code")
    if (code === null || pre.parentNode === null) continue

    const wrapper = doc.createElement("div")
    wrapper.className = "md-code"

    const head = doc.createElement("div")
    head.className = "md-code__head"

    const lang = extractCodeLanguage(code.getAttribute("class"))
    const langNode = doc.createElement("span")
    langNode.className = "md-code__lang"
    langNode.textContent = lang

    const button = doc.createElement("button")
    button.type = "button"
    button.className = "md-code__copy"
    button.textContent = "Copiar"
    button.setAttribute("aria-label", lang === "" ? "Copiar código" : `Copiar código ${lang}`)

    let timer
    button.addEventListener("click", async () => {
      const ok = await copyCodeText(code.textContent ?? "", options.clipboard, doc)
      if (timer !== undefined) cancel(timer)
      button.textContent = ok ? "Copiado" : "Error"
      button.setAttribute("data-copied", ok ? "true" : "error")
      timer = schedule(() => {
        button.textContent = "Copiar"
        button.removeAttribute("data-copied")
        timer = undefined
      }, resetMs)
    })

    head.append(langNode, button)
    pre.parentNode.insertBefore(wrapper, pre)
    wrapper.append(head, pre)
  }
}
