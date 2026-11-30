/**
 * Composición de sesión `a2ui` (D293).
 *
 * Es `capabilities` más las tools del canal de superficies (`render_ui` y `read_ui`), montadas antes
 * del agente para que el registro de tools esté completo cuando el agente se monte. No cambia
 * ninguna otra capacidad: el perfil `a2ui` hereda fs, shell y web igual que `dev`.
 *
 * La entrada vive en el lanzador porque el catálogo y el validador son del producto A2UI; los
 * arneses la registran en `sessionCompositions` y el perfil la elige por nombre. Sin esa entrada, el
 * perfil `a2ui` no resuelve y el lanzador cae al árbol mínimo con un aviso, que es el lado seguro.
 */

import type { CapabilitiesCompositionOptions, SessionCompositionEntry } from "@rorqual/harness"
import { capabilitiesComposition, sessionNode } from "@rorqual/harness"
import { renderUiComponent } from "./tool.ts"

/** Entrada `a2ui`: el agente de trabajo con el canal de superficies. */
export function a2uiComposition(
  options: CapabilitiesCompositionOptions,
): SessionCompositionEntry {
  const base = capabilitiesComposition(options)
  return {
    name: "a2ui",
    description:
      "Agente de trabajo con las tools `render_ui` y `read_ui` y el catálogo del kit A2UI.",
    ...(base.kinds === undefined ? {} : { kinds: base.kinds }),
    ...(base.options === undefined ? {} : { options: base.options }),
    build(settings) {
      const nodes = base.build(settings)
      const renderUi = sessionNode("render-ui", renderUiComponent())
      const agent = nodes.findIndex((node) => node.id === "agent")
      return agent === -1
        ? [...nodes, renderUi]
        : [...nodes.slice(0, agent), renderUi, ...nodes.slice(agent)]
    },
  }
}
