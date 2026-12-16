/**
 * Ciclo de vida de las superficies en el transcript de `web-a2ui` (D322).
 *
 * Comprueba en puro (sin DOM) la coexistencia del congelado por acción y los flujos multi-turno
 * sobre el mismo `surfaceId`: actualizar una superficie viva la muta en su sitio; actualizar una
 * congelada conserva el bloque anterior arriba y monta una instancia viva nueva en el turno actual;
 * `deleteSurface` retira una viva y solo desvincula una congelada; y el replay cronológico aplica
 * cada snapshot a la instancia que lo disparó.
 */
import { assert, assertEquals } from "@std/assert"
import catalogDocument from "../../launcher/src/a2ui/catalog.json" with { type: "json" }
import { compileCatalog } from "../a2ui/lib/a2ui/catalog.js"
import { createSurfaceStore } from "../a2ui/lib/a2ui/surface.js"
import { surfaceOfSnapshot } from "../a2ui/lib/a2ui/snapshot.js"
import { createSnapshot, toText } from "../a2ui/lib/a2ui/tree.js"
import { createSurfaceLifecycle, surfaceIdsOf } from "../a2ui/lib/surfaces.js"

const catalog = compileCatalog(catalogDocument)

function gameSurface(word = "_ _ _ _", letter = "") {
  return [{
    version: "1.0",
    createSurface: {
      surfaceId: "palabra-oculta",
      catalogId: catalog.id,
      sendDataModel: true,
      dataModel: { juego: { palabra: word, letra: letter, fallos: 0 } },
      components: [
        { id: "root", component: "Card", child: "body" },
        { id: "body", component: "Column", children: ["masked", "field", "probar"] },
        { id: "masked", component: "Text", text: { "@path": "/juego/palabra" }, variant: "code" },
        { id: "field", component: "TextField", label: "Letra", value: { "@path": "/juego/letra" } },
        {
          id: "probar",
          component: "Button",
          child: "probar-label",
          action: {
            event: {
              name: "palabra.letra",
              userMessage: "Pruebo una letra",
              context: { letra: { "@path": "/juego/letra" } },
            },
          },
        },
        { id: "probar-label", component: "Text", text: "Probar" },
      ],
    },
  }]
}

function updateTurn(word: string, failures: number) {
  return [
    {
      version: "1.0",
      updateDataModel: {
        surfaceId: "palabra-oculta",
        path: "/juego",
        value: { palabra: word, letra: "", fallos: failures },
      },
    },
  ]
}

Deno.test("surfaces: surfaceIdsOf extrae ids únicos en orden", () => {
  assertEquals(
    surfaceIdsOf([
      { version: "1.0", createSurface: { surfaceId: "a" } },
      { version: "1.0", updateDataModel: { surfaceId: "a", path: "/x", value: 1 } },
      { version: "1.0", updateComponents: { surfaceId: "b", components: [] } },
    ]),
    ["a", "b"],
  )
})

Deno.test("surfaces: actualizar una viva la reubica abajo y una congelada se remonta nueva (D322, D323)", () => {
  const store = createSurfaceStore({ catalog })
  const lifecycle = createSurfaceLifecycle<{ readonly id: number }>()

  // 1. Creación inicial → mount nuevo (`reopened: false`).
  assert(store.applyAll(gameSurface()).ok)
  const firstSteps = lifecycle.planBatch(store, gameSurface())
  assertEquals(firstSteps.length, 1)
  assertEquals(firstSteps[0]?.kind, "mount")
  if (firstSteps[0]?.kind === "mount") assertEquals(firstSteps[0].reopened, false)
  const block1 = { id: 1 }
  lifecycle.bind("palabra-oculta", block1)

  // 2. Actualización mientras sigue viva (p. ej. usuario escribió por chat) → relocate abajo,
  // devolviendo `previousRef` para contraer la tarjeta anterior a 1 línea.
  const liveUpdate = updateTurn("_ _ _ _", 0)
  assert(store.applyAll(liveUpdate).ok)
  const liveSteps = lifecycle.planBatch(store, liveUpdate)
  assertEquals(liveSteps.length, 1)
  assertEquals(liveSteps[0]?.kind, "relocate")
  if (liveSteps[0]?.kind === "relocate") assertEquals(liveSteps[0].previousRef, block1)
  const block2 = { id: 2 }
  lifecycle.bind("palabra-oculta", block2)
  assertEquals(lifecycle.liveRef("palabra-oculta"), block2)

  // 3. Acción del usuario congela `block2`; `liveRef` deja de devolverlo.
  assertEquals(lifecycle.freeze("palabra-oculta"), block2)
  assertEquals(lifecycle.freeze("palabra-oculta"), undefined)
  assertEquals(lifecycle.liveRef("palabra-oculta"), undefined)

  // 4. Actualización posterior del agente sobre el mismo `surfaceId` → mount nuevo (`reopened: true`)
  // con `previousRef` apuntando al bloque congelado.
  const turn3 = updateTurn("_ a _ _", 1)
  assert(store.applyAll(turn3).ok)
  const reopenSteps = lifecycle.planBatch(store, turn3)
  assertEquals(reopenSteps.length, 1)
  assertEquals(reopenSteps[0]?.kind, "mount")
  assert(reopenSteps[0]?.kind === "mount" && reopenSteps[0].reopened)
  assertEquals(reopenSteps[0].previousRef, block2)
  const block3 = { id: 3 }
  lifecycle.bind("palabra-oculta", block3)
  assertEquals(lifecycle.liveRef("palabra-oculta"), block3)
})

Deno.test("surfaces: múltiples ciclos congelar + actualizar no agotan maxSurfaces", () => {
  const store = createSurfaceStore({ catalog })
  const lifecycle = createSurfaceLifecycle<{ readonly turn: number }>()
  assert(store.applyAll(gameSurface()).ok)
  lifecycle.planBatch(store, gameSurface())
  lifecycle.bind("palabra-oculta", { turn: 1 })

  // 6 ciclos (por encima del límite de 4 superficies vivas) sobre un mismo `surfaceId`.
  for (let turn = 2; turn <= 7; turn += 1) {
    assert(lifecycle.freeze("palabra-oculta") !== undefined)
    const batch = updateTurn(`t${turn}`, turn - 1)
    assert(store.applyAll(batch).ok)
    const steps = lifecycle.planBatch(store, batch)
    assertEquals(steps.length, 1)
    assertEquals(steps[0]?.kind, "mount")
    if (steps[0]?.kind === "mount") assertEquals(steps[0].reopened, true)
    lifecycle.bind("palabra-oculta", { turn })
  }
  assertEquals(store.list().length, 1)
  assertEquals(lifecycle.size, 1)
  assertEquals(lifecycle.liveRef("palabra-oculta"), { turn: 7 })
})

Deno.test("surfaces: deleteSurface desmonta una viva y solo desvincula una congelada", () => {
  const store = createSurfaceStore({ catalog })
  const lifecycle = createSurfaceLifecycle<{ readonly id: string }>()

  // Viva → unmount (se retira del DOM).
  assert(store.applyAll(gameSurface()).ok)
  lifecycle.bind("palabra-oculta", { id: "viva" })
  const del = [{ version: "1.0", deleteSurface: { surfaceId: "palabra-oculta" } }]
  assert(store.applyAll(del).ok)
  const vivaSteps = lifecycle.planBatch(store, del)
  assertEquals(vivaSteps, [{ kind: "unmount", surfaceId: "palabra-oculta", ref: { id: "viva" } }])
  assertEquals(lifecycle.size, 0)

  // Congelada → detach (el bloque congelado permanece como historial en el DOM).
  assert(store.applyAll(gameSurface()).ok)
  lifecycle.bind("palabra-oculta", { id: "congelada" })
  lifecycle.freeze("palabra-oculta")
  assert(store.applyAll(del).ok)
  const frozenSteps = lifecycle.planBatch(store, del)
  assertEquals(frozenSteps, [{
    kind: "detach",
    surfaceId: "palabra-oculta",
    ref: { id: "congelada" },
  }])
  assertEquals(lifecycle.size, 0)
})

Deno.test("surfaces: el replay cronológico congela cada snapshot en su bloque y deja el último vivo", () => {
  // Construye dos snapshots reales de turnos sucesivos sobre el mismo `surfaceId`.
  const buildStore = createSurfaceStore({ catalog })
  assert(buildStore.applyAll(gameSurface("_ _ _ _", "")).ok)
  assert(
    buildStore.apply({
      version: "1.0",
      updateDataModel: { surfaceId: "palabra-oculta", path: "/juego/letra", value: "g" },
    }).ok,
  )
  const snap1 = createSnapshot(buildStore.surface("palabra-oculta")!, {
    via: "event",
    name: "palabra.letra",
    componentId: "probar",
  })

  assert(buildStore.applyAll(updateTurn("_ _ _ _", 1)).ok)
  assert(
    buildStore.apply({
      version: "1.0",
      updateDataModel: { surfaceId: "palabra-oculta", path: "/juego/letra", value: "a" },
    }).ok,
  )
  const snap2 = createSnapshot(buildStore.surface("palabra-oculta")!, {
    via: "event",
    name: "palabra.letra",
    componentId: "probar",
  })

  // Replay cronológico de la conversación completa: 3 bloques (dos congelados + uno vivo).
  const transcript = [
    { kind: "render_ui", messages: gameSurface("_ _ _ _", "") },
    { kind: "snapshot", snapshot: snap1 },
    { kind: "render_ui", messages: updateTurn("_ _ _ _", 1) },
    { kind: "snapshot", snapshot: snap2 },
    { kind: "render_ui", messages: updateTurn("_ a _ _", 1) },
  ] as const

  const replayStore = createSurfaceStore({ catalog })
  const lifecycle = createSurfaceLifecycle<{
    readonly index: number
    frozen: boolean
    text: string
  }>()
  const mounted: { readonly index: number; frozen: boolean; text: string }[] = []

  for (const item of transcript) {
    if (item.kind === "render_ui") {
      assert(replayStore.applyAll(item.messages).ok)
      for (const step of lifecycle.planBatch(replayStore, item.messages)) {
        if (step.kind === "mount") {
          const block = {
            index: mounted.length + 1,
            frozen: false,
            text: toText(step.surface as Parameters<typeof toText>[0]),
          }
          mounted.push(block)
          lifecycle.bind(step.surfaceId, block)
        }
      }
    } else {
      const ref = lifecycle.freeze(item.snapshot.surfaceId)
      assert(ref !== undefined)
      const checked = surfaceOfSnapshot(item.snapshot, { catalog })
      assert(checked.ok)
      ref.frozen = true
      ref.text = toText(checked.surface)
    }
  }

  assertEquals(mounted.length, 3)
  assertEquals(mounted[0]?.frozen, true)
  assert(mounted[0]?.text.includes("g"))
  assertEquals(mounted[1]?.frozen, true)
  assert(mounted[1]?.text.includes("a"))
  assertEquals(mounted[2]?.frozen, false)
  assert(mounted[2]?.text.includes("_ a _ _"))
})
