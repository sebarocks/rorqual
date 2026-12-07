/**
 * Rutas propias de la composición `web-a2ui` (D289, D290, D295).
 *
 * El modo es un cliente en paralelo al modo `web`: sirve su shell bajo `/a2ui/` y publica el
 * catálogo que el cliente compila. La raíz redirige al shell para que el enlace de lanzamiento
 * (`/auth/launch` redirige a `/`) aterrice en el cliente correcto, sin tocar el fallback del modo
 * `web`.
 *
 * `POST /a2ui/sessions/:id/actions` es el otro extremo de una acción de superficie (cortes 4 y 5):
 * el cliente manda el mensaje `action` de A2UI, con el snapshot congelado si lo tiene, y el host
 * decide —tool directa o turno— con la resolución de `actions.ts`. La ruta no ejecuta nada por su
 * cuenta: entrega el call al run manager para que la aprobación y el transcript sean los mismos que
 * los de una llamada del agente.
 */
import type { Component } from "../app.ts"
import { HarnessError } from "@rorqual/harness"
import catalogDocument from "./catalog.json" with { type: "json" }
import { dispatchAction, readActionBody } from "./actions.ts"
import type { A2uiSurfaces } from "./service.ts"

const NO_STORE = { "cache-control": "no-store" } as const
const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", ...NO_STORE } as const

/** Componente que registra la raíz, el prefijo, el catálogo y la ruta de acciones del modo `a2ui`. */
export function a2uiRoutesComponent(): Component {
  return {
    inject: ["http", "sessionStore", "sessionRuns", "runManager"],
    provide: [],
    apply: async function* (ctx) {
      const sessions = ctx.sessionStore
      const runs = ctx.sessionRuns
      const runManager = ctx.runManager
      yield ctx.http.register({
        method: "GET",
        path: "/",
        access: "principal",
        handler: () =>
          new Response(null, {
            status: 302,
            headers: { location: "/a2ui/", ...NO_STORE },
          }),
      })
      yield ctx.http.register({
        method: "GET",
        path: "/a2ui/catalog.json",
        access: "principal",
        handler: () =>
          new Response(JSON.stringify(catalogDocument), {
            headers: { "content-type": "application/json; charset=utf-8", ...NO_STORE },
          }),
      })
      yield ctx.http.register({
        method: "POST",
        path: "/a2ui/sessions/:id/actions",
        access: "principal",
        handler: async (request, { params }) => {
          const action = await readActionBody(request)
          const status = runs.status(params.id)
          if (status === "missing") {
            throw new HarnessError("not_found", `Unknown session: ${params.id}`)
          }
          if (status === "running") {
            throw new HarnessError("conflict", `Session is running: ${params.id}`)
          }
          const session = await sessions.open(params.id)
          if (session === undefined) {
            throw new HarnessError("conflict", `Session is not idle: ${params.id}`)
          }
          const outcome = await dispatchAction(action, {
            surfaces: session.service("a2ui") as A2uiSurfaces | undefined,
            hasTool: (name) => session.tools.definition(name) !== undefined,
            startTurn: (input, turn) => runManager.start(params.id, input, turn),
            invokeTool: (input, call, turn) => runManager.invokeTool(params.id, input, call, turn),
          })
          return new Response(JSON.stringify(outcome), {
            status: 202,
            headers: JSON_HEADERS,
          })
        },
      })
    },
  }
}
