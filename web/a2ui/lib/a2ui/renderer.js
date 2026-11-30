/**
 * Renderer DOM del kit A2UI.
 *
 * Convierte una superficie (`components` + `dataModel`) en DOM del kit, sin framework y sin bundler.
 * La unidad de reconciliación es la **instancia** —`id` + `scope` + `índice`—, no el componente: una
 * plantilla de lista repite el mismo componente una vez por item y cada copia conserva su elemento,
 * su foco y su texto en curso. `updateComponents` y `updateDataModel` actualizan esos elementos en
 * su sitio; solo se recrea lo que cambia de forma (el `variant` de un `Text`, el `axis` de un
 * `Divider`, una entrada que pasa a `longText`).
 *
 * El renderer no valida el protocolo: eso lo hace `surface.js` antes de dibujar. Aquí se resuelven
 * bindings y funciones, se evalúan `@checks`, se escriben las dos vías del data model y se disparan
 * las acciones. Un fallo de binding o de función se pinta como bloque de error y no deja la
 * superficie a medias: la fase de resolución termina antes de tocar el DOM.
 *
 * Reglas de producto que viven aquí y no en el protocolo: el congelado (`inert`) al disparar una
 * `action.event`, y la escritura del data model local desde los inputs. El snapshot y su
 * persistencia son del cliente.
 */

import { isPlainObject, joinPath, resolve, resolveDeep } from "./binding.js"
import { coerceBoolean, rendererFunctions } from "./functions.js"
import { childLinks, walk } from "./tree.js"

/** @typedef {{ code: string, path: string, message: string }} A2uiError */

/** Componentes que este renderer sabe dibujar; el catálogo es la otra mitad del contrato. */
const IMPLEMENTED = new Set([
  "Text",
  "Button",
  "TextField",
  "CheckBox",
  "Slider",
  "Select",
  "Badge",
  "List",
  "Divider",
  "Card",
  "Row",
  "Column",
  "KeyValue",
])

/** Contenedores con hijos de superficie; el resto gestiona su DOM interno. */
const CONTAINERS = new Set(["Button", "Card", "Row", "Column", "List"])

/**
 * Crea un renderer para uno o más contenedores.
 *
 * @param {{
 *   catalog: { id: string, components: Map<string, unknown>, functions: Map<string, unknown> },
 *   functions?: Record<string, Function> | Map<string, Function>,
 *   limits?: { maxNodes?: number, maxDepth?: number },
 *   onAction?: (message: unknown, detail: { via: "event" | "functionCall", name: string, componentId: string, surfaceId: string }) => void,
 *   onDataChange?: (change: { surfaceId: string, path: string, value: unknown }) => void,
 *   onError?: (error: A2uiError, detail: { surfaceId: string }) => void,
 *   now?: () => Date,
 * }} options
 */
export function createRenderer({
  catalog,
  functions = rendererFunctions,
  limits = {},
  onAction,
  onDataChange,
  onError,
  now = () => new Date(),
} = {}) {
  if (catalog?.components?.get === undefined) {
    throw new TypeError("createRenderer necesita un catálogo compilado")
  }
  /** @type {WeakMap<Element, View>} */
  const views = new WeakMap()
  const config = { maxNodes: limits.maxNodes ?? 200, maxDepth: limits.maxDepth ?? 12 }

  /**
   * Dibuja o actualiza una superficie en un contenedor.
   *
   * @param {Element} container
   * @param {{ id: string, catalogId?: string, components: Map<string, Record<string, unknown>>, dataModel: unknown }} surface
   * @param {{ frozen?: boolean }} [options]
   */
  function render(container, surface, options = {}) {
    if (!isElement(container)) throw new TypeError("render necesita un elemento contenedor")
    if (surface === undefined || surface === null) {
      clear(container)
      return
    }
    const view = viewOf(container)
    // Una superficie congelada es el registro de lo que se envió: no vuelve a cambiar. La identidad
    // del objeto distingue la misma superficie actualizada de una recreada con el mismo id (otro
    // store, `deleteSurface` + `createSurface`), que sí se vuelve a dibujar.
    const sameSurface = view.surface === surface
    if (view.frozen && sameSurface) return
    if (!sameSurface) reset(view)
    view.surfaceId = surface.id
    container.dataset.surfaceId = surface.id
    if (options.frozen === true) view.frozen = true

    const walked = walk(surface, config)
    if (walked.error !== undefined) {
      fail(view, walked.error)
      return
    }
    const unknown = walked.nodes.find((entry) => !IMPLEMENTED.has(entry.node.component))
    if (unknown !== undefined) {
      fail(view, {
        code: "VALIDATION_FAILED",
        path: `/components/${unknown.id}`,
        message: `tipo no implementado por el renderer: ${unknown.node.component}`,
      })
      return
    }

    // Fase 1: resolver todo. Si algo falla, el DOM sigue como estaba.
    const plans = []
    const occurrences = new Map()
    try {
      for (const entry of walked.nodes) {
        const base = baseKey(entry)
        const occurrence = occurrences.get(base) ?? 0
        occurrences.set(base, occurrence + 1)
        plans.push(planEntry(`${base}\u0000${occurrence}`, entry, surface))
      }
    } catch (error) {
      fail(view, errorOf(error, "/components"))
      return
    }
    // Los hijos se referencian por id + scope + índice; el contador de ocurrencias se consume en el
    // mismo orden en que la caminata creó las instancias.
    const consumed = new Map()
    for (const plan of plans) {
      plan.childKeys = plan.childBases.map((base) => {
        const next = consumed.get(base) ?? 0
        consumed.set(base, next + 1)
        return `${base}\u0000${next}`
      })
    }

    // Fase 2: crear o actualizar los elementos, componer hijos y montar la raíz.
    const focus = captureFocus(container)
    const records = new Map()
    for (const plan of plans) {
      const record = view.records.get(plan.key) ?? createRecord(plan, view)
      applyRecord(record, plan)
      records.set(plan.key, record)
    }
    for (const plan of plans) {
      const record = records.get(plan.key)
      for (const key of record.childKeys) {
        const child = records.get(key)
        if (child !== undefined) record.children.push(child.el)
      }
    }
    for (const plan of plans) {
      const record = records.get(plan.key)
      if (record.children.length > 0) composeChildren(record)
    }
    const root = plans.length > 0 ? records.get(plans[0].key) : undefined
    if (root !== undefined) mount(container, root.el)
    for (const [key, record] of view.records) {
      if (!records.has(key)) record.el.remove()
    }
    view.records = records
    view.surface = surface
    view.error = undefined
    applyFrozen(view)
    restoreFocus(focus)
  }

  /**
   * Congela un contenedor sin acción asociada (por ejemplo, al reenviar una superficie congelada).
   *
   * @param {Element} container
   */
  function freeze(container) {
    const view = views.get(container)
    if (view === undefined) return
    view.frozen = true
    applyFrozen(view)
  }

  /** Vacía un contenedor y olvida su superficie. @param {Element} container */
  function dispose(container) {
    const view = views.get(container)
    if (view === undefined) return
    reset(view)
    views.delete(container)
  }

  /**
   * @param {string} key
   * @param {{ id: string, node: Record<string, unknown>, scope: string, index?: number }} entry
   * @param {{ id: string, dataModel: unknown }} surface
   */
  function planEntry(key, entry, surface) {
    const context = { data: surface.dataModel, scope: entry.scope, index: entry.index, functions }
    const node = entry.node
    return {
      key,
      id: entry.id,
      scope: entry.scope,
      index: entry.index,
      node,
      surface,
      type: String(node.component),
      kind: kindOf(node),
      props: propsOf(node, context),
      childBases: CONTAINERS.has(String(node.component))
        ? childLinks(node, surface.dataModel, entry.scope, entry.index).map((link) => linkKey(link))
        : [],
      childKeys: [],
    }
  }

  /**
   * @param {ReturnType<typeof planEntry>} plan
   * @param {View} view
   * @returns {Record<string, unknown>}
   */
  function createRecord(plan, view) {
    const record = {
      key: plan.key,
      type: plan.type,
      kind: plan.kind,
      el: undefined,
      node: plan.node,
      surface: plan.surface,
      scope: plan.scope,
      index: plan.index,
      view,
      children: [],
      childKeys: [],
      touched: false,
      check: undefined,
    }
    record.el = createElement(record, plan.props)
    return record
  }

  /**
   * @param {Record<string, unknown>} record
   * @param {ReturnType<typeof planEntry>} plan
   */
  function applyRecord(record, plan) {
    if (record.type !== plan.type || record.kind !== plan.kind) {
      record.type = plan.type
      record.kind = plan.kind
      const replacement = createElement(record, plan.props)
      if (record.el.parentNode !== null) record.el.replaceWith(replacement)
      record.el = replacement
    }
    record.node = plan.node
    record.surface = plan.surface
    record.scope = plan.scope
    record.index = plan.index
    record.childKeys = plan.childKeys
    record.children = []
    patchElement(record, plan.props)
    applyAccessibility(record, plan.node, {
      data: plan.surface.dataModel,
      scope: plan.scope,
      index: plan.index,
      functions,
    })
  }

  /**
   * @param {Record<string, unknown>} record
   * @param {Record<string, unknown>} props
   * @returns {Element}
   */
  function createElement(record, props) {
    switch (record.type) {
      case "Text":
        return document.createElement(textTag(props.variant))
      case "Button": {
        const button = element("button", "a2ui-btn")
        button.type = "button"
        button.addEventListener("click", () => fireAction(record))
        return button
      }
      case "TextField":
        return createTextField(record, props)
      case "CheckBox":
        return createCheckBox(record)
      case "Slider":
        return createSlider(record)
      case "Select":
        return createSelect(record)
      case "Badge":
        return element("span", "a2ui-badge")
      case "List":
        return element("div", "a2ui-list")
      case "Divider":
        return props.axis === "vertical"
          ? element("div", "a2ui-divider a2ui-divider--vertical")
          : element("hr", "a2ui-divider")
      case "Card":
        return element("section", "a2ui-card")
      case "Row":
        return element("div", "a2ui-row")
      case "Column":
        return element("div", "a2ui-col")
      case "KeyValue":
        return element("dl", "a2ui-kv")
      default:
        return element("div", "a2ui-unknown")
    }
  }

  /**
   * @param {Record<string, unknown>} record
   * @param {Record<string, unknown>} props
   */
  function patchElement(record, props) {
    switch (record.type) {
      case "Text": {
        const variant = typeof props.variant === "string" ? props.variant : "body"
        record.el.className = `a2ui-text a2ui-text--${variant}`
        record.el.textContent = display(props.text)
        applyWeight(record.el, props.weight)
        break
      }
      case "Button": {
        const variant = typeof props.variant === "string" ? props.variant : "default"
        record.el.className = `a2ui-btn a2ui-btn--${variant}`
        record.el.disabled = props.check.invalid === true
        record.el.title = props.check.invalid === true ? String(props.check.message) : ""
        applyWeight(record.el, props.weight)
        break
      }
      case "TextField":
        patchTextField(record, props)
        break
      case "CheckBox":
        patchCheckBox(record, props)
        break
      case "Slider":
        patchSlider(record, props)
        break
      case "Select":
        patchSelect(record, props)
        break
      case "Badge": {
        const tone = typeof props.tone === "string" ? props.tone : "neutral"
        record.el.className = `a2ui-badge a2ui-badge--${tone}`
        record.el.textContent = display(props.text)
        applyWeight(record.el, props.weight)
        break
      }
      case "List": {
        record.el.className = "a2ui-list"
        record.el.dataset.direction = props.direction === "horizontal" ? "horizontal" : "vertical"
        record.el.dataset.align = typeof props.align === "string" ? props.align : "stretch"
        applyWeight(record.el, props.weight)
        break
      }
      case "Divider":
        record.el.className = props.axis === "vertical"
          ? "a2ui-divider a2ui-divider--vertical"
          : "a2ui-divider"
        record.el.setAttribute(
          "aria-orientation",
          props.axis === "vertical" ? "vertical" : "horizontal",
        )
        applyWeight(record.el, props.weight)
        break
      case "Card":
        applyWeight(record.el, props.weight)
        break
      case "Row":
      case "Column": {
        record.el.className = record.type === "Row" ? "a2ui-row" : "a2ui-col"
        record.el.dataset.justify = typeof props.justify === "string" ? props.justify : "start"
        record.el.dataset.align = typeof props.align === "string" ? props.align : "stretch"
        applyWeight(record.el, props.weight)
        break
      }
      case "KeyValue": {
        const rows = (props.rows ?? []).map((row) => {
          const wrapper = element("div", "a2ui-kv__row")
          wrapper.append(
            element("dt", "a2ui-kv__label", display(row.label)),
            element("dd", "a2ui-kv__value", display(row.value)),
          )
          return wrapper
        })
        record.el.replaceChildren(...rows)
        applyWeight(record.el, props.weight)
        break
      }
      default:
        break
    }
  }

  /**
   * @param {Record<string, unknown>} record
   * @param {Record<string, unknown>} props
   */
  function createTextField(record, props) {
    const id = domId(record)
    const wrapper = element("div", "a2ui-field")
    const label = element("label", "a2ui-field__label")
    label.htmlFor = id
    const input = props.variant === "longText"
      ? document.createElement("textarea")
      : document.createElement("input")
    if (input.tagName === "TEXTAREA") input.rows = 3
    input.id = id
    input.className = "a2ui-input"
    const check = element("p", "a2ui-check")
    check.id = `${id}-check`
    check.hidden = true
    input.setAttribute("aria-describedby", check.id)
    input.addEventListener("input", () => {
      record.touched = true
      writeValue(record, readInputValue(record))
      renderCheck(record)
    })
    input.addEventListener("blur", () => {
      record.touched = true
      renderCheck(record)
    })
    wrapper.append(label, input, check)
    return wrapper
  }

  /**
   * @param {Record<string, unknown>} record
   * @param {Record<string, unknown>} props
   */
  function patchTextField(record, props) {
    const label = record.el.querySelector("label")
    const input = record.el.querySelector("input, textarea")
    if (label === null || input === null) return
    label.textContent = display(props.label)
    if (input.tagName !== "TEXTAREA") {
      input.type = props.variant === "obscured"
        ? "password"
        : props.variant === "number"
        ? "number"
        : "text"
      if (props.variant === "number") input.inputMode = "decimal"
    }
    input.placeholder = props.placeholder === undefined ? "" : display(props.placeholder)
    if (document.activeElement !== input) input.value = display(props.value)
    record.check = props.check.invalid === true ? props.check.message : undefined
    renderCheck(record)
    applyWeight(record.el, props.weight)
  }

  /** @param {Record<string, unknown>} record @returns {Element} */
  function createCheckBox(record) {
    const field = element("div", "a2ui-check-field")
    const wrapper = element("label", "a2ui-check-row")
    const input = element("input")
    input.type = "checkbox"
    const text = element("span", "a2ui-check-row__label")
    const check = element("p", "a2ui-check")
    check.id = `${domId(record)}-check`
    check.hidden = true
    input.setAttribute("aria-describedby", check.id)
    input.addEventListener("change", () => {
      record.touched = true
      writeValue(record, input.checked)
      renderCheck(record)
    })
    wrapper.append(input, text)
    field.append(wrapper, check)
    return field
  }

  /**
   * @param {Record<string, unknown>} record
   * @param {Record<string, unknown>} props
   */
  function patchCheckBox(record, props) {
    const input = record.el.querySelector("input")
    const text = record.el.querySelector("span")
    if (input === null || text === null) return
    text.textContent = display(props.label)
    if (document.activeElement !== input) input.checked = props.value === true
    record.check = props.check.invalid === true ? props.check.message : undefined
    renderCheck(record)
    applyWeight(record.el, props.weight)
  }

  /** @param {Record<string, unknown>} record @returns {Element} */
  function createSlider(record) {
    const id = domId(record)
    const wrapper = element("div", "a2ui-field")
    const label = element("label", "a2ui-field__label")
    label.htmlFor = id
    const input = element("input", "a2ui-slider")
    input.id = id
    input.type = "range"
    const output = element("output", "a2ui-slider__value")
    const check = element("p", "a2ui-check")
    check.id = `${id}-check`
    check.hidden = true
    input.setAttribute("aria-describedby", check.id)
    input.addEventListener("input", () => {
      record.touched = true
      writeValue(record, Number(input.value))
      output.textContent = input.value
      renderCheck(record)
    })
    wrapper.append(label, input, output, check)
    return wrapper
  }

  /**
   * @param {Record<string, unknown>} record
   * @param {Record<string, unknown>} props
   */
  function patchSlider(record, props) {
    const label = record.el.querySelector("label")
    const input = record.el.querySelector("input")
    const output = record.el.querySelector("output")
    if (label === null || input === null || output === null) return
    label.textContent = display(props.label)
    const min = Number(props.min ?? 0)
    const max = Number(props.max ?? 100)
    input.min = String(min)
    input.max = String(max)
    if (typeof props.steps === "number" && props.steps > 1) {
      input.step = String((max - min) / (props.steps - 1))
    } else {
      input.removeAttribute("step")
    }
    if (document.activeElement !== input) input.value = String(props.value ?? min)
    output.textContent = input.value
    record.check = props.check.invalid === true ? props.check.message : undefined
    renderCheck(record)
    applyWeight(record.el, props.weight)
  }

  /** @param {Record<string, unknown>} record @returns {Element} */
  function createSelect(record) {
    const id = domId(record)
    const wrapper = element("div", "a2ui-field")
    const label = element("label", "a2ui-field__label")
    label.htmlFor = id
    const select = element("select", "a2ui-select")
    select.id = id
    select.addEventListener("change", () => {
      record.touched = true
      writeValue(record, select.value)
    })
    wrapper.append(label, select)
    return wrapper
  }

  /**
   * @param {Record<string, unknown>} record
   * @param {Record<string, unknown>} props
   */
  function patchSelect(record, props) {
    const label = record.el.querySelector("label")
    const select = record.el.querySelector("select")
    if (label === null || select === null) return
    label.textContent = display(props.label)
    const signature = JSON.stringify(props.options ?? [])
    if (select.dataset.signature !== signature) {
      const options = (props.options ?? []).map((option) => {
        const item = element("option", undefined, display(option.label))
        item.value = String(option.value ?? "")
        return item
      })
      select.replaceChildren(...options)
      select.dataset.signature = signature
    }
    const value = String(props.value ?? "")
    if (document.activeElement !== select) select.value = value
    applyWeight(record.el, props.weight)
  }

  /** @param {Record<string, unknown>} record */
  function renderCheck(record) {
    const check = record.el.querySelector(".a2ui-check")
    const input = record.el.querySelector("input, textarea")
    const invalid = record.touched === true && typeof record.check === "string" &&
      record.check.length > 0
    if (check !== null) {
      check.hidden = !invalid
      check.textContent = invalid ? record.check : ""
    }
    if (input !== null) {
      if (invalid) input.setAttribute("aria-invalid", "true")
      else input.removeAttribute("aria-invalid")
    }
  }

  /** Escribe el data model local desde un input de dos vías. @param {Record<string, unknown>} record */
  function writeValue(record, value) {
    const binding = record.node.value
    if (!isPlainObject(binding) || typeof binding["@path"] !== "string") return
    onDataChange?.({
      surfaceId: record.surface.id,
      path: joinPath(record.scope, binding["@path"]),
      value,
    })
  }

  /** @param {Record<string, unknown>} record */
  function readInputValue(record) {
    const input = record.el.querySelector("input, textarea")
    if (input === null) return ""
    if (record.node.variant === "number") return input.value === "" ? null : Number(input.value)
    return input.value
  }

  /** @param {Record<string, unknown>} record */
  function fireAction(record) {
    const view = record.view
    if (view.frozen) return
    const action = record.node.action
    if (!isPlainObject(action)) return
    const context = {
      data: record.surface.dataModel,
      scope: record.scope,
      index: record.index,
      functions,
    }
    if (isPlainObject(action.event)) {
      const event = action.event
      const message = {
        version: "1.0",
        action: {
          name: String(event.name),
          surfaceId: record.surface.id,
          sourceComponentId: record.node.id,
          timestamp: now().toISOString(),
          context: isPlainObject(event.context) ? resolveDeep(event.context, context) : {},
        },
      }
      if (event.userMessage !== undefined) {
        const text = resolve(event.userMessage, context)
        if (text !== undefined && text !== null) message.action.userMessage = String(text)
      }
      // El congelado precede al aviso: el cliente captura el snapshot de una superficie ya inerte.
      view.frozen = true
      applyFrozen(view)
      onAction?.(message, {
        via: "event",
        name: message.action.name,
        componentId: record.node.id,
        surfaceId: record.surface.id,
      })
      return
    }
    if (isPlainObject(action.functionCall)) {
      const call = action.functionCall
      const name = String(call["@call"])
      const fn = functions instanceof Map ? functions.get(name) : functions?.[name]
      if (typeof fn !== "function") {
        reportError(view, {
          code: "EXPRESSION_ERROR",
          path: `/components/${record.node.id}/action/functionCall`,
          message: `función no implementada: ${name}`,
        })
        return
      }
      try {
        const args = isPlainObject(call.args) ? resolveDeep(call.args, context) : {}
        const result = fn(args, context)
        // Una función pura no abre turno ni congela; si valida, deja el mensaje en su componente.
        if (isPlainObject(result) && typeof result.valid === "boolean") {
          record.check = result.valid ? undefined : String(result.message ?? "Valor no válido.")
          record.touched = true
          renderCheck(record)
        }
      } catch (error) {
        reportError(view, errorOf(error, `/components/${record.node.id}/action`))
      }
    }
  }

  /** @param {View} view */
  function applyFrozen(view) {
    if (view.frozen !== true) return
    view.container.dataset.frozen = "true"
    view.container.inert = true
    view.container.setAttribute("aria-disabled", "true")
  }

  /**
   * @param {View} view
   * @param {A2uiError} error
   */
  function fail(view, error) {
    reportError(view, error)
    view.records = new Map()
    view.container.replaceChildren(failureBlock(error))
  }

  /**
   * @param {View} view
   * @param {A2uiError} error
   */
  function reportError(view, error) {
    view.error = error
    onError?.(error, { surfaceId: view.surfaceId ?? "" })
  }

  /** @param {View} view */
  function reset(view) {
    view.records = new Map()
    view.surface = undefined
    view.frozen = false
    view.error = undefined
    view.container.replaceChildren()
    view.container.inert = false
    view.container.removeAttribute("aria-disabled")
    delete view.container.dataset.frozen
    delete view.container.dataset.surfaceId
  }

  /** @param {Element} container */
  function clear(container) {
    const view = views.get(container)
    if (view !== undefined) reset(view)
    else container.replaceChildren()
  }

  /** @param {Element} container @param {Element} root */
  function mount(container, root) {
    if (container.firstChild === root) {
      while (root.nextSibling !== null) root.nextSibling.remove()
      return
    }
    container.replaceChildren(root)
  }

  /** @param {Element} container @returns {View} */
  function viewOf(container) {
    let view = views.get(container)
    if (view === undefined) {
      view = {
        container,
        surfaceId: undefined,
        frozen: false,
        records: new Map(),
        error: undefined,
      }
      views.set(container, view)
    }
    return view
  }

  return { render, freeze, dispose }
}

/**
 * @param {Record<string, unknown>} node
 * @param {{ data?: unknown, scope?: string, index?: number, functions?: unknown }} context
 */
function propsOf(node, context) {
  const checks = evaluateChecks(node, context)
  const weight = typeof node.weight === "number" ? node.weight : undefined
  switch (node.component) {
    case "Text":
      return {
        text: resolve(node.text, context),
        variant: typeof node.variant === "string" ? node.variant : "body",
        weight,
      }
    case "Button":
      return {
        variant: typeof node.variant === "string" ? node.variant : "default",
        weight,
        check: checks,
      }
    case "TextField":
      return {
        label: resolve(node.label, context),
        value: resolve(node.value, context),
        placeholder: node.placeholder === undefined
          ? undefined
          : resolve(node.placeholder, context),
        variant: typeof node.variant === "string" ? node.variant : "shortText",
        weight,
        check: checks,
      }
    case "CheckBox":
      return {
        label: resolve(node.label, context),
        value: coerceBoolean(resolve(node.value, context)),
        weight,
        check: checks,
      }
    case "Slider":
      return {
        label: node.label === undefined ? undefined : resolve(node.label, context),
        min: typeof node.min === "number" ? node.min : 0,
        max: typeof node.max === "number" ? node.max : 100,
        value: resolve(node.value, context),
        steps: typeof node.steps === "number" ? node.steps : undefined,
        weight,
        check: checks,
      }
    case "Select":
      return {
        label: node.label === undefined ? undefined : resolve(node.label, context),
        options: (Array.isArray(node.options) ? node.options : []).map((option) => ({
          label: resolve(option.label, context),
          value: resolve(option.value, context),
        })),
        value: resolve(node.value, context),
        weight,
        check: checks,
      }
    case "Badge":
      return {
        text: resolve(node.text, context),
        tone: typeof node.tone === "string" ? node.tone : "neutral",
        weight,
      }
    case "List":
      return {
        direction: typeof node.direction === "string" ? node.direction : "vertical",
        align: typeof node.align === "string" ? node.align : "stretch",
        weight,
      }
    case "Divider":
      return { axis: node.axis === "vertical" ? "vertical" : "horizontal", weight }
    case "Card":
      return { weight }
    case "Row":
    case "Column":
      return {
        justify: typeof node.justify === "string" ? node.justify : "start",
        align: typeof node.align === "string" ? node.align : "stretch",
        weight,
      }
    case "KeyValue":
      return {
        rows: (Array.isArray(node.rows) ? node.rows : []).map((row) => ({
          label: resolve(row.label, context),
          value: resolve(row.value, context),
        })),
        weight,
      }
    default:
      return {}
  }
}

/**
 * Evalúa `@checks` en orden y devuelve el primer fallo.
 *
 * @param {Record<string, unknown>} node
 * @param {{ data?: unknown, scope?: string, index?: number, functions?: unknown }} context
 * @returns {{ invalid: boolean, message?: string }}
 */
function evaluateChecks(node, context) {
  const checks = Array.isArray(node["@checks"]) ? node["@checks"] : []
  for (const check of checks) {
    if (!isPlainObject(check) || check.condition === undefined) continue
    const result = resolveDeep(check.condition, context)
    if (coerceBoolean(result) === true) continue
    const own = isPlainObject(result) && typeof result.message === "string"
      ? result.message
      : undefined
    return {
      invalid: true,
      message: typeof check.message === "string" ? check.message : own ?? "Valor no válido.",
    }
  }
  return { invalid: false }
}

/** @param {Record<string, unknown>} node */
function kindOf(node) {
  switch (node.component) {
    case "Text":
      return typeof node.variant === "string" ? node.variant : "body"
    case "Divider":
      return node.axis === "vertical" ? "vertical" : "horizontal"
    case "TextField":
      return node.variant === "longText" ? "longText" : "input"
    default:
      return ""
  }
}

/** @param {{ id: string, scope: string, index?: number }} entry */
function baseKey(entry) {
  return `${entry.id}\u0000${entry.scope}\u0000${entry.index ?? ""}`
}

/** @param {{ id: string, scope: string, index?: number }} link */
function linkKey(link) {
  return `${link.id}\u0000${link.scope}\u0000${link.index ?? ""}`
}

/** @param {string} variant */
function textTag(variant) {
  if (variant === "heading") return "h3"
  if (variant === "code") return "pre"
  return "p"
}

/** @param {string} tag @param {string | undefined} className @param {string | undefined} text */
function element(tag, className, text) {
  const node = document.createElement(tag)
  if (className !== undefined) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

/**
 * @param {Record<string, unknown>} record
 * @param {Record<string, unknown>} node
 * @param {Record<string, unknown>} context
 */
function applyAccessibility(record, node, context) {
  const el = record.el
  const attributes = node["@accessibility"]
  const values = isPlainObject(attributes) ? attributes : {}
  for (
    const [prop, attribute] of [
      ["label", "aria-label"],
      ["description", "aria-description"],
    ]
  ) {
    const value = values[prop]
    if (value === undefined) el.removeAttribute(attribute)
    else el.setAttribute(attribute, String(resolve(value, context) ?? ""))
  }
  if (typeof values.live === "string" && ["off", "polite", "assertive"].includes(values.live)) {
    el.setAttribute("aria-live", values.live)
  } else {
    el.removeAttribute("aria-live")
  }
  el.hidden = values.hidden === undefined ? false : coerceBoolean(resolve(values.hidden, context))
}

/** @param {Element} el @param {unknown} weight */
function applyWeight(el, weight) {
  if (typeof weight === "number" && Number.isFinite(weight)) {
    el.style.flexGrow = String(weight)
    el.style.flexShrink = "1"
    el.style.flexBasis = "0%"
  } else {
    el.style.removeProperty("flex-grow")
    el.style.removeProperty("flex-shrink")
    el.style.removeProperty("flex-basis")
  }
}

/** @param {Record<string, unknown>} record */
function composeChildren(record) {
  const desired = record.children
  const keep = new Set(desired)
  for (const child of [...record.el.children]) {
    if (!keep.has(child)) child.remove()
  }
  let cursor = null
  for (const child of desired) {
    const reference = cursor === null ? record.el.firstElementChild : cursor.nextElementSibling
    if (reference !== child) record.el.insertBefore(child, reference)
    cursor = child
  }
}

/** @param {Record<string, unknown>} record */
function domId(record) {
  const surface = String(record.surface.id).replaceAll(/[^\w-]/g, "-")
  const key = String(record.key).replaceAll(/[^\w-]/g, "-")
  return `a2ui-${surface}-${key}`
}

/** @param {Element} container */
function captureFocus(container) {
  const active = document.activeElement
  if (!isElement(active) || !container.contains(active)) return undefined
  const selection = typeof active.selectionStart === "number"
    ? {
      start: active.selectionStart,
      end: active.selectionEnd,
      direction: active.selectionDirection,
    }
    : undefined
  return { el: active, selection }
}

/**
 * @param {{ el: Element, selection?: { start: number, end: number, direction?: string } } | undefined} focus
 */
function restoreFocus(focus) {
  if (focus === undefined || !focus.el.isConnected) return
  if (document.activeElement !== focus.el) focus.el.focus({ preventScroll: true })
  if (focus.selection !== undefined) {
    try {
      focus.el.setSelectionRange(
        focus.selection.start,
        focus.selection.end,
        focus.selection.direction,
      )
    } catch {
      // El elemento dejó de admitir selección; el foco ya está donde importa.
    }
  }
}

/** @param {unknown} error @param {string} path @returns {A2uiError} */
function errorOf(error, path) {
  return {
    code: "EXPRESSION_ERROR",
    path,
    message: error instanceof Error ? error.message : String(error),
  }
}

/**
 * Bloque visible de un rechazo, con código y path. Lo usa el renderer y el cliente cuando el host
 * rechaza un lote antes de dibujar.
 *
 * @param {A2uiError} error
 */
export function failureBlock(error) {
  const wrapper = element("div", "a2ui-failure")
  wrapper.setAttribute("role", "alert")
  wrapper.append(
    element("p", "a2ui-failure__code", `${error.code} · ${error.path}`),
    element("p", "a2ui-failure__message", error.message),
  )
  return wrapper
}

/** @param {unknown} value @returns {string} */
function display(value) {
  if (value === null || value === undefined) return ""
  if (typeof value === "string") return value
  if (typeof value === "number" || typeof value === "boolean") return String(value)
  try {
    return JSON.stringify(value) ?? ""
  } catch {
    return String(value)
  }
}

/** @param {unknown} value @returns {value is Element} */
function isElement(value) {
  return typeof Element !== "undefined" && value instanceof Element
}

/**
 * @typedef {{
 *   container: Element,
 *   surface: unknown,
 *   surfaceId: string | undefined,
 *   frozen: boolean,
 *   records: Map<string, Record<string, unknown>>,
 *   error: A2uiError | undefined,
 * }} View
 */
