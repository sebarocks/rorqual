/**
 * Núcleo puro de A2UI: catálogo, protocolo, binding, árbol y superficies.
 *
 * Los fixtures usan el catálogo real (`launcher/src/a2ui/catalog.json`) para que la prueba también
 * cubra el documento: si el catálogo y el núcleo se separan, esto falla.
 */
import { assert, assertEquals, assertStringIncludes, assertThrows } from "@std/assert"
import catalogDocument from "../../launcher/src/a2ui/catalog.json" with { type: "json" }
import { BindingError, readPath, resolve, writePath } from "../a2ui/lib/a2ui/binding.js"
import { compileCatalog } from "../a2ui/lib/a2ui/catalog.js"
import { readEnvelope } from "../a2ui/lib/a2ui/protocol.js"
import { createSurfaceStore } from "../a2ui/lib/a2ui/surface.js"
import { createSnapshot, toText } from "../a2ui/lib/a2ui/tree.js"

const catalog = compileCatalog(catalogDocument)
const functions = {
  formatCurrency: ({ value, currency }: { value: number; currency: string }) =>
    `${value} ${currency}`,
}

/** @param {unknown[]} components @param {unknown} dataModel */
function create(components: unknown[], dataModel: unknown = {}) {
  return {
    version: "1.0",
    createSurface: {
      surfaceId: "s-1",
      catalogId: catalog.id,
      sendDataModel: true,
      components,
      dataModel,
    },
  }
}

/** @param {unknown} result */
function failure(result: unknown) {
  return (result as { ok: false; error: { code: string; path: string; message: string } }).error
}

const fresh = () => createSurfaceStore({ catalog })

const orderComponents = [
  { id: "root", component: "Card", child: "body" },
  { id: "body", component: "Column", children: ["title", "total", "cancel"] },
  { id: "title", component: "Text", text: { "@path": "/order/id" }, variant: "heading" },
  {
    id: "total",
    component: "KeyValue",
    rows: [
      {
        label: "Total",
        value: {
          "@call": "formatCurrency",
          args: { value: { "@path": "/order/total" }, currency: "EUR" },
        },
      },
    ],
  },
  {
    id: "cancel",
    component: "Button",
    child: "cancel-label",
    variant: "danger",
    action: {
      event: {
        name: "order.cancel",
        userMessage: "Cancelar el pedido",
        context: { orderId: { "@path": "/order/id" } },
      },
    },
  },
  { id: "cancel-label", component: "Text", text: "Cancelar pedido" },
]

Deno.test("el catálogo compila los 13 componentes y las 6 funciones", () => {
  assertEquals(catalog.id, "rorqual.dev:a2ui-kit@1")
  assertEquals(catalog.components.size, 13)
  assertEquals(catalog.functions.size, 6)
  assertEquals(catalog.components.get("Button")?.allowedChildren, ["Text"])
  assert(catalog.components.get("Button")?.props.has("@checks"))
  assertEquals(catalog.functions.get("email")?.returnType, "validationResult")
})

Deno.test("el documento declara lo que exige catalog_definition", () => {
  const document = catalogDocument as {
    protocolVersion: string
    $defs: { anyComponent: { oneOf: unknown[] }; anyFunction: { oneOf: unknown[] } }
    components: Record<
      string,
      {
        properties?: { component?: { const?: string } }
        allOf?: { properties?: { component?: { const?: string } } }[]
      }
    >
    functions: Record<string, { returnType?: string; allowedCallers?: string }>
  }
  assertEquals(document.protocolVersion, "1.0")
  assertEquals(document.$defs.anyComponent.oneOf.length, 13)
  assertEquals(document.$defs.anyFunction.oneOf.length, 6)
  for (const [name, definition] of Object.entries(document.components)) {
    const inline = definition.properties?.component?.const
    const inAllOf = definition.allOf?.find((part) => part.properties?.component)?.properties
      ?.component
      ?.const
    assertEquals(inline ?? inAllOf, name)
  }
  for (const definition of Object.values(document.functions)) {
    assert(typeof definition.returnType === "string")
    assertEquals(definition.allowedCallers, "rendererOnly")
  }
})

Deno.test("el sobre exige version y una sola clave de tipo", () => {
  assertEquals(readEnvelope({ version: "1.0", createSurface: { surfaceId: "x" } }).ok, true)
  const missingVersion = failure(readEnvelope({ createSurface: {} }))
  assertEquals(missingVersion.path, "/version")
  assertStringIncludes(missingVersion.message, "en la raíz del mensaje")
  assertEquals(readEnvelope({ version: "1.0", createSurface: {}, updateComponents: {} }).ok, false)
  assertEquals(
    failure(readEnvelope({ version: "1.0", action: { name: "x" } })).code,
    "UNSUPPORTED_MESSAGE",
  )
})

Deno.test("crea una superficie y la proyecta a texto", () => {
  const store = fresh()
  assertEquals(
    store.applyAll([create(orderComponents, { order: { id: "A-42", total: 680 } })]).ok,
    true,
  )
  const surface = store.surface("s-1")
  assert(surface !== undefined)
  assertEquals(toText(surface, { functions }), "A-42\nTotal: 680 EUR\nCancelar pedido")
})

Deno.test("la plantilla de lista repite el item y resuelve @index", () => {
  const store = fresh()
  const result = store.applyAll([
    create(
      [
        { id: "root", component: "Column", children: { path: "/guests", componentId: "guest" } },
        { id: "guest", component: "Row", children: ["g-name", "g-index"] },
        { id: "g-name", component: "Text", text: { "@path": "name" } },
        { id: "g-index", component: "Text", text: { "@call": "@index" } },
      ],
      { guests: [{ name: "Ada" }, { name: "Linus" }] },
    ),
  ])
  assertEquals(result.ok, true)
  const surface = store.surface("s-1")
  assert(surface !== undefined)
  assertEquals(toText(surface), "Ada\n0\nLinus\n1")
})

Deno.test("un ciclo o una profundidad excesiva rechazan", () => {
  const cycle = fresh().applyAll([
    create([
      { id: "root", component: "Column", children: ["a"] },
      { id: "a", component: "Column", children: ["root"] },
    ]),
  ])
  assertEquals(cycle.ok, false)
  assertEquals(failure(cycle).code, "VALIDATION_FAILED")

  const shallow = createSurfaceStore({ catalog, limits: { maxDepth: 1 } })
  const deep = shallow.applyAll([
    create([
      { id: "root", component: "Column", children: ["a"] },
      { id: "a", component: "Column", children: ["b"] },
      { id: "b", component: "Text", text: "fin" },
    ]),
  ])
  assertEquals(deep.ok, false)
  assertEquals(failure(deep).message, "profundidad excedida")
})

Deno.test("updateDataModel hace upsert, borra con null y reemplaza la raíz", () => {
  const store = fresh()
  store.applyAll([create(orderComponents, { order: { id: "A-42" } })])
  const surface = store.surface("s-1")
  assert(surface !== undefined)
  assertEquals(
    store.apply({
      version: "1.0",
      updateDataModel: { surfaceId: "s-1", path: "/order/status", value: "ok" },
    }).ok,
    true,
  )
  assertEquals(readPath(surface.dataModel, "/order/status"), "ok")
  store.apply({
    version: "1.0",
    updateDataModel: { surfaceId: "s-1", path: "/order/status", value: null },
  })
  assertEquals(
    Object.hasOwn(readPath(surface.dataModel, "/order") as Record<string, unknown>, "status"),
    false,
  )
  store.apply({
    version: "1.0",
    updateDataModel: { surfaceId: "s-1", path: "/", value: { otro: 1 } },
  })
  assertEquals(surface.dataModel, { otro: 1 })
})

Deno.test("updateComponents reemplaza por id y no rompe la superficie si falla", () => {
  const store = fresh()
  store.applyAll([
    create([
      { id: "root", component: "Column", children: ["a"] },
      { id: "a", component: "Text", text: "uno" },
    ]),
  ])
  const surface = store.surface("s-1")
  assert(surface !== undefined)
  const updated = store.apply({
    version: "1.0",
    updateComponents: {
      surfaceId: "s-1",
      components: [{ id: "a", component: "Text", text: "dos" }],
    },
  })
  assertEquals(updated.ok, true)
  assertEquals(toText(surface), "dos")

  const broken = store.apply({
    version: "1.0",
    updateComponents: {
      surfaceId: "s-1",
      components: [{ id: "a", component: "Column", children: ["root"] }],
    },
  })
  assertEquals(broken.ok, false)
  assertEquals((surface.components.get("a") as { component: string }).component, "Text")
})

Deno.test("deleteSurface y las operaciones sobre una superficie inexistente", () => {
  const store = fresh()
  assertEquals(
    failure(store.apply({ version: "1.0", deleteSurface: { surfaceId: "s-1" } })).code,
    "INTEGRITY_ERROR",
  )
  store.applyAll([create([{ id: "root", component: "Text", text: "hola" }])])
  assertEquals(store.apply({ version: "1.0", deleteSurface: { surfaceId: "s-1" } }).ok, true)
  assertEquals(
    failure(store.apply({ version: "1.0", deleteSurface: { surfaceId: "s-1" } })).code,
    "INTEGRITY_ERROR",
  )
})

Deno.test("los límites de nodos y de bytes rechazan", () => {
  const store = createSurfaceStore({ catalog, limits: { maxNodes: 2 } })
  const nodes = store.applyAll([
    create([
      { id: "root", component: "Column", children: ["a", "b"] },
      { id: "a", component: "Text", text: "a" },
      { id: "b", component: "Text", text: "b" },
    ]),
  ])
  assertEquals(nodes.ok, false)
  assertEquals(failure(nodes).message, "demasiados componentes")

  const bytes = createSurfaceStore({ catalog, limits: { maxBytes: 80 } })
  const tooBig = bytes.applyAll([
    create([{ id: "root", component: "Text", text: "x".repeat(200) }]),
  ])
  assertEquals(tooBig.ok, false)
  assertEquals(failure(tooBig).message, "el lote excede el límite de bytes")
})

Deno.test("rechaza tipos, props, ids y padres fuera de contrato", () => {
  const store = fresh()
  assertEquals(
    failure(store.applyAll([create([{ id: "root", component: "Nope" }])])).path,
    "/components/0/component",
  )
  assertEquals(
    failure(store.applyAll([create([{ id: "root", component: "Text", text: "x", extra: 1 }])]))
      .path,
    "/components/0/extra",
  )
  assertEquals(
    failure(store.applyAll([create([{ id: "root", component: "Text" }])])).path,
    "/components/0/text",
  )
  const duplicated = store.applyAll([
    create([
      { id: "root", component: "Text", text: "a" },
      { id: "root", component: "Text", text: "b" },
    ]),
  ])
  assertEquals(failure(duplicated).code, "VALIDATION_FAILED")
  const badChild = store.applyAll([
    create([
      { id: "root", component: "Button", child: "label", action: { event: { name: "x" } } },
      { id: "label", component: "Badge", text: "no" },
    ]),
  ])
  assertEquals(failure(badChild).code, "UNALLOWED_CHILD")
  assertEquals(
    failure(store.applyAll([create([{ id: "a", component: "Text", text: "x" }])])).message,
    'falta el componente "root"',
  )
})

Deno.test("valida acciones, funciones y @checks", () => {
  const ok = fresh().applyAll([
    create(
      [
        {
          id: "root",
          component: "TextField",
          label: "Correo",
          value: { "@path": "/form/email" },
          "@checks": [
            {
              condition: { "@call": "email", args: { value: { "@path": "/form/email" } } },
              message: "Correo inválido",
            },
          ],
        },
      ],
      { form: { email: "a@b.c" } },
    ),
  ])
  assertEquals(ok.ok, true)

  const bothActions = fresh().applyAll([
    create([
      {
        id: "root",
        component: "Button",
        child: "label",
        action: { event: { name: "x" }, functionCall: { "@call": "formatCurrency", args: {} } },
      },
      { id: "label", component: "Text", text: "x" },
    ]),
  ])
  assertEquals(bothActions.ok, false)

  assertEquals(
    failure(
      fresh().applyAll([
        create([{ id: "root", component: "Text", text: { "@call": "noExiste" } }]),
      ]),
    ).code,
    "VALIDATION_FAILED",
  )
  assertEquals(
    failure(
      fresh().applyAll([create([{ id: "root", component: "Text", text: "x", "@checks": [] }])]),
    ).path,
    "/components/0/@checks",
  )
})

Deno.test("binding: paths, @call, @index, escritura y error de función", () => {
  assertEquals(readPath({ a: { b: 2 } }, "/a/b"), 2)
  assertEquals(readPath({ a: 1 }, "/"), { a: 1 })
  assertEquals(
    resolve({ "@path": "name" }, { data: { guests: [{ name: "Ada" }] }, scope: "/guests/0" }),
    "Ada",
  )
  assertEquals(
    resolve({ "@call": "formatCurrency", args: { value: { "@path": "/n" }, currency: "EUR" } }, {
      data: { n: 3 },
      functions,
    }),
    "3 EUR",
  )
  assertEquals(resolve({ "@call": "@index", args: { offset: 1 } }, { index: 2 }), 3)
  assertEquals(writePath({}, "/a/b", 1), { a: { b: 1 } })
  assertEquals(writePath({ a: 1 }, "/a", null), {})
  assertThrows(() => resolve({ "@call": "noExiste" }, { functions }), BindingError)
})

Deno.test("el snapshot no comparte referencias con la superficie", () => {
  const store = fresh()
  store.applyAll([create(orderComponents, { order: { id: "A-42", total: 680 } })])
  const surface = store.surface("s-1")
  assert(surface !== undefined)
  const snapshot = createSnapshot(surface, {
    via: "event",
    name: "order.cancel",
    componentId: "cancel",
  })
  assertEquals(snapshot.frozenBy.name, "order.cancel")
  const title = surface.components.get("title") as { text: unknown }
  const before = title.text
  title.text = "mutado"
  const saved = (snapshot.tree as { id: string; text: unknown }[]).find((item) =>
    item.id === "title"
  )
  assertEquals(saved?.text, before)
  surface.dataModel.order = { id: "B-7" }
  assertEquals(readPath(snapshot.dataModel, "/order/id"), "A-42")
})

Deno.test("los errores de validación indican claves permitidas y tipos esperados (D322)", () => {
  const store = fresh()
  assert(store.applyAll([create(orderComponents, { order: { id: "A-42", total: 680 } })]).ok)

  const unknownType = failure(
    fresh().applyAll([create([{ id: "root", component: "Boton" }])]),
  )
  assertStringIncludes(unknownType.message, "disponibles:")
  assertStringIncludes(unknownType.message, "Button")

  const unknownProp = failure(
    fresh().applyAll([create([{ id: "root", component: "Text", text: "x", extra: 1 }])]),
  )
  assertStringIncludes(unknownProp.message, "en Text")
  assertStringIncludes(unknownProp.message, "permitidas:")

  const badUpdate = failure(
    store.apply({
      version: "1.0",
      updateDataModel: { surfaceId: "s-1", dataModel: { a: 1 } },
    }),
  )
  assertStringIncludes(badUpdate.message, "permitidas: surfaceId, path, value")

  const badCheck = failure(
    fresh().applyAll([
      create([{
        id: "root",
        component: "TextField",
        label: "A",
        value: { "@path": "/a" },
        "@checks": [{ "@call": "required", args: { value: { "@path": "/a" } } }],
      }]),
    ]),
  )
  assertStringIncludes(badCheck.message, "permitidas: condition, message")

  const badFn = failure(
    fresh().applyAll([
      create([{ id: "root", component: "Text", text: { "@call": "noExiste" } }]),
    ]),
  )
  assertStringIncludes(badFn.message, "disponibles:")
  assertStringIncludes(badFn.message, "formatString")
})
