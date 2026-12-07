/**
 * Renderer del corte 2: funciones del catálogo, fixture y rechazos.
 *
 * El fixture se aplica al store real con el catálogo real: si el renderer y el contrato se separan,
 * esta prueba falla antes que el navegador. Lo que necesita DOM —reconciliación, foco, congelado e
 * `inert`— se comprueba en el cliente con el fixture, no aquí.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert"
import catalogDocument from "../../launcher/src/a2ui/catalog.json" with { type: "json" }
import {
  coerceBoolean,
  email,
  formatCurrency,
  formatDate,
  formatNumber,
  formatString,
  rendererFunctions,
  required,
} from "../a2ui/lib/a2ui/functions.js"
import { compileCatalog } from "../a2ui/lib/a2ui/catalog.js"
import { createSurfaceStore } from "../a2ui/lib/a2ui/surface.js"
import {
  checkSnapshotSize,
  MAX_ACTION_BYTES,
  MAX_SNAPSHOT_BYTES,
  surfaceOfSnapshot,
} from "../a2ui/lib/a2ui/snapshot.js"
import { childLinks, createSnapshot, toText } from "../a2ui/lib/a2ui/tree.js"
import {
  agentUpdateMessages,
  fixtureMessages,
  invalidMessages,
  SURFACE_ID,
} from "../a2ui/fixture.js"

const catalog = compileCatalog(catalogDocument)
const functions = rendererFunctions

/** @param {readonly unknown[]} messages */
function storeWith(messages = fixtureMessages) {
  const store = createSurfaceStore({ catalog })
  const result = store.applyAll(messages)
  assert(result.ok, `el lote no aplicó: ${JSON.stringify(result)}`)
  return store
}

Deno.test("funciones: formatString interpola paths, índices y llamadas anidadas", () => {
  const data = { order: { id: "A-42", total: 680 } }
  assertEquals(formatString({ value: "Pedido ${/order/id}" }, { data, functions }), "Pedido A-42")
  assertEquals(formatString({ value: "Nada: ${/order/missing}." }, { data, functions }), "Nada: .")
  assertEquals(
    formatString({ value: "Escape \\${/order/id}" }, { data, functions }),
    "Escape ${/order/id}",
  )
  assertEquals(
    formatString({ value: "#${@index(offset: 1)}" }, { data, index: 4, functions }),
    "#5",
  )
  assertEquals(
    formatString({ value: "${name}" }, { data: { name: "Soporte" }, functions }),
    "Soporte",
  )
  assertStringIncludes(
    formatString(
      { value: "${formatCurrency(value:${/order/total}, currency:'EUR')}" },
      { data, functions },
    ),
    "680",
  )
})

Deno.test("funciones: formato de número, moneda y fecha", () => {
  assertEquals(formatNumber({ value: 1000, grouping: false }), "1000")
  assert(/^1[.,]50$/.test(formatNumber({ value: 1.5, decimals: 2 })))
  assertStringIncludes(formatCurrency({ value: 680, currency: "EUR" }), "680")
  const local = new Date(2026, 5, 8, 12, 30)
  assertEquals(formatDate({ value: local, format: "yyyy-MM-dd HH:mm" }), "2026-06-08 12:30")
  assertEquals(formatDate({ value: local, format: "H:mm a" }), "12:30 PM")
  assertEquals(formatDate({ value: local, format: "yy" }), "26")
})

Deno.test("funciones: required, email y coerción a booleano", () => {
  assertEquals(required({ value: "" }).valid, false)
  assertEquals(required({ value: "x" }).valid, true)
  assertEquals(required({ value: null }).valid, false)
  assertEquals(required({ value: [] }).valid, false)
  assertEquals(required({ value: 0 }).valid, true)
  assertEquals(email({ value: "a@b.co" }).valid, true)
  assertEquals(email({ value: "a@b" }).valid, false)
  assertEquals(coerceBoolean({ valid: false }), false)
  assertEquals(coerceBoolean({ valid: true }), true)
  assertEquals(coerceBoolean(null), false)
  assertEquals(coerceBoolean(""), false)
  assertEquals(coerceBoolean("x"), true)
})

Deno.test("fixture: la superficie de pedido valida y se proyecta a texto", () => {
  const store = storeWith()
  const surface = store.surface(SURFACE_ID)
  assert(surface !== undefined)
  const text = toText(surface, { functions })
  assertStringIncludes(text, "Pedido A-42")
  assertStringIncludes(text, "Acme Studio")
  assertStringIncludes(text, "680")
  assertStringIncludes(text, "1.\nSoporte anual")
  assertStringIncludes(text, "2.\nHoras extra")
  assertStringIncludes(text, "480")
  assertStringIncludes(text, "Cancelar pedido")
})

Deno.test("fixture: la plantilla de lista ata cada item a su scope e índice", () => {
  const surface = storeWith().surface(SURFACE_ID)
  assert(surface !== undefined)
  const items = surface.components.get("items")
  assert(items !== undefined)
  const links = childLinks(items, surface.dataModel, "", undefined)
  assertEquals(links.length, 2)
  assertEquals(links[0], { id: "item", scope: "/order/items/0", index: 0 })
  assertEquals(links[1], { id: "item", scope: "/order/items/1", index: 1 })
})

Deno.test("fixture: el update del agente reemplaza por id sin reabrir la superficie", () => {
  const store = storeWith()
  const result = store.applyAll(agentUpdateMessages(1))
  assert(result.ok)
  const surface = store.surface(SURFACE_ID)
  assert(surface !== undefined)
  const order = surface.dataModel.order as { status: string }
  assertEquals(order.status, "En revisión")
  assertEquals(surface.components.get("status")?.tone, "accent")
  assertEquals(surface.components.get("note")?.text, "El pedido está retenido en revisión.")

  assert(store.applyAll(agentUpdateMessages(2)).ok)
  assertEquals(
    (store.surface(SURFACE_ID)?.dataModel.order as { status: string }).status,
    "En preparación",
  )
})

Deno.test("fixture: el store no aliasa el data model de los mensajes", () => {
  const store = storeWith()
  assert(
    store.apply({
      version: "1.0",
      updateDataModel: {
        surfaceId: SURFACE_ID,
        path: "/order/reason",
        value: "mutado por el cliente",
      },
    }).ok,
  )
  const replay = storeWith()
  const order = replay.surface(SURFACE_ID)?.dataModel.order as { reason: string }
  assertEquals(order.reason, "")
})

Deno.test("applyAll es atómico y conserva la identidad de la superficie", () => {
  const store = storeWith()
  const before = store.surface(SURFACE_ID)
  assert(before !== undefined)
  const result = store.applyAll([
    {
      version: "1.0",
      updateDataModel: { surfaceId: SURFACE_ID, path: "/order/status", value: "mutado" },
    },
    {
      version: "1.0",
      updateComponents: {
        surfaceId: SURFACE_ID,
        components: [{ id: "roto", component: "Boton", text: "no existe" }],
      },
    },
  ])
  assert(!result.ok)
  assertEquals(result.error.code, "VALIDATION_FAILED")
  assertEquals(store.surface(SURFACE_ID), before)
  const order = before.dataModel.order as { status: string }
  assertEquals(order.status, "En preparación")

  const fresh = createSurfaceStore({ catalog })
  const created = fresh.applyAll([
    {
      version: "1.0",
      createSurface: {
        surfaceId: "s-tmp",
        catalogId: catalog.id,
        components: [
          { id: "root", component: "Card", child: "body" },
          { id: "body", component: "Text", text: "hola" },
        ],
        dataModel: {},
      },
    },
    { version: "1.0", updateDataModel: { surfaceId: "s-tmp", path: "/x", value: 1 } },
    {
      version: "1.0",
      updateComponents: {
        surfaceId: "s-tmp",
        components: [{ id: "roto", component: "Boton", text: "no existe" }],
      },
    },
  ])
  assert(!created.ok)
  assertEquals(fresh.list().length, 0)
})

Deno.test("fixture: un tipo fuera de catálogo rechaza con código y path", () => {
  const store = createSurfaceStore({ catalog })
  const result = store.applyAll(invalidMessages)
  assert(!result.ok)
  assertEquals(result.error.code, "VALIDATION_FAILED")
  assertEquals(result.error.path, "/components/3/component")
  assertStringIncludes(result.error.message, "Boton")
  assertEquals(store.list().length, 0)
})

Deno.test("snapshot: una superficie congelada recompone y se valida contra el catálogo", () => {
  const store = storeWith()
  const surface = store.surface(SURFACE_ID)
  assert(surface !== undefined)
  const snapshot = createSnapshot(surface, {
    via: "event",
    name: "order.cancel",
    componentId: "cancel",
  })
  const checked = surfaceOfSnapshot(snapshot, { catalog })
  assert(checked.ok, JSON.stringify(checked))
  assertEquals(checked.surface.id, SURFACE_ID)
  assertEquals(checked.surface.catalogId, catalog.id)
  // El snapshot no comparte referencias con la superficie viva: mutar uno no toca la otra.
  assertEquals(checked.surface.components.size, surface.components.size)
  assert(checked.surface.components !== surface.components)
  // El árbol reconstruido pasa el presupuesto del store y produce el mismo texto.
  const live = toText(surface)
  assert(live.length > 0)
  assertEquals(toText(checked.surface), live)
})

Deno.test("snapshot: uno inventado o corrupto se rechaza con código y path", () => {
  const store = storeWith()
  const surface = store.surface(SURFACE_ID)
  assert(surface !== undefined)
  const base = () =>
    createSnapshot(surface, { via: "event", name: "order.cancel", componentId: "cancel" })
  const cases: readonly [unknown, string][] = [
    [undefined, "/uiSnapshot"],
    [{ ...base(), catalogId: "otro:kit@9" }, "/uiSnapshot/catalogId"],
    [{ ...base(), surfaceId: "" }, "/uiSnapshot/surfaceId"],
    [{ ...base(), tree: [] }, "/uiSnapshot/tree"],
    [{ ...base(), dataModel: [1, 2] }, "/uiSnapshot/dataModel"],
    [{ ...base(), dataModel: undefined }, "/uiSnapshot/dataModel"],
    [
      { ...base(), frozenBy: { via: "click", name: "x", componentId: "y" } },
      "/uiSnapshot/frozenBy",
    ],
    [{ ...base(), frozenBy: { via: "event", name: "", componentId: "y" } }, "/uiSnapshot/frozenBy"],
    [{ ...base(), extra: 1 }, "/uiSnapshot/extra"],
    [
      { ...base(), tree: [{ id: "root", component: "Card", child: "fantasma" }] },
      "/uiSnapshot/tree/root/child",
    ],
    [
      { ...base(), tree: [{ id: "root", component: "Boton" }] },
      "/uiSnapshot/tree/root/component",
    ],
    [
      {
        ...base(),
        tree: base().tree.map((component) =>
          (component as Record<string, unknown>).id === "cancel"
            ? { ...(component as Record<string, unknown>), propInventada: 1 }
            : component
        ),
      },
      "/uiSnapshot/tree/cancel/propInventada",
    ],
    [
      {
        ...base(),
        tree: base().tree.map((component) =>
          (component as Record<string, unknown>).id === "cancel"
            ? { ...(component as Record<string, unknown>), "@catalogId": "otro:kit@9" }
            : component
        ),
      },
      "/uiSnapshot/tree/cancel/@catalogId",
    ],
    [
      {
        ...base(),
        // `Column` admite `Column` como padre: el grafo llega al ciclo y lo detecta `walk`.
        tree: [
          { id: "root", component: "Column", children: ["a"] },
          { id: "a", component: "Column", children: ["root"] },
        ],
      },
      "/uiSnapshot/tree",
    ],
  ]
  for (const [value, path] of cases) {
    const checked = surfaceOfSnapshot(value, { catalog })
    assert(!checked.ok, `no rechazó ${JSON.stringify(value)?.slice(0, 60)}`)
    assertEquals(checked.error.code, "VALIDATION_FAILED")
    assertEquals(checked.error.path, path)
  }
})

Deno.test("snapshot: el presupuesto de bytes se comprueba antes de persistir", () => {
  const store = storeWith()
  const surface = store.surface(SURFACE_ID)
  assert(surface !== undefined)
  const snapshot = createSnapshot(surface, {
    via: "event",
    name: "order.cancel",
    componentId: "cancel",
  })
  assert(checkSnapshotSize(snapshot).ok)
  assert(checkSnapshotSize(snapshot, 10).ok === false)
  const tight = checkSnapshotSize(snapshot, 10)
  assert(!tight.ok && tight.error.path === "/uiSnapshot")
  // El cuerpo que transporta el snapshot tiene presupuesto propio y mayor.
  assertEquals(MAX_SNAPSHOT_BYTES, 64 * 1024)
  assertEquals(MAX_ACTION_BYTES, 96 * 1024)
  assert(MAX_ACTION_BYTES > MAX_SNAPSHOT_BYTES)
})

Deno.test("toText: un @call sin funciones no vacía la proyección", () => {
  const store = createSurfaceStore({ catalog })
  assert(
    store.applyAll([{
      version: "1.0",
      createSurface: {
        surfaceId: "s-call",
        catalogId: catalog.id,
        dataModel: {},
        components: [
          { id: "root", component: "Column", children: ["t", "kv"] },
          { id: "t", component: "Text", text: "Hola" },
          {
            id: "kv",
            component: "KeyValue",
            rows: [{
              label: "Total",
              value: { "@call": "formatCurrency", args: { value: 1, currency: "EUR" } },
            }],
          },
        ],
      },
    }]).ok,
  )
  const surface = store.surface("s-call")
  assert(surface !== undefined)
  // El `@call` sin funciones queda sin texto —no revienta— y con ellas se resuelve. El formato de
  // moneda depende del locale del runtime, así que se compara contra el resultado de la función.
  assertEquals(toText(surface), "Hola")
  assertStringIncludes(
    toText(surface, { functions: rendererFunctions }),
    `Total: ${formatCurrency({ value: 1, currency: "EUR" })}`,
  )
})
