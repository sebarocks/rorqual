/**
 * Composición de sesión `a2ui` (D293).
 *
 * Es `capabilities` más las tools del canal de superficies (`render_ui` y `read_ui`), montadas antes
 * del agente para que el registro de tools esté completo cuando el agente se monte. No cambia
 * ninguna otra capacidad: el perfil `a2ui` hereda fs, shell y web igual que `dev`.
 *
 * **Aprobación automática por defecto (D309).** El shell A2UI es una conversación de producto, no
 * una consola de administración: cada tarjeta de confirmación corta el turno y el cliente no ofrece
 * un botón de «permitir todo». Por eso la entrada pone `approval.auto: true` cuando el perfil no
 * declara `approval.auto`, y el lanzador lo anuncia al arrancar. No es silencio ni un privilegio
 * nuevo: cada autorización queda auditada con `decidedBy: "auto"`, instalar un artefacto sigue
 * preguntando y el perfil puede volver a `ask` con `capabilities.approval.auto: false`.
 *
 * La entrada vive en el lanzador porque el catálogo y el validador son del producto A2UI; los
 * arneses la registran en `sessionCompositions` y el perfil la elige por nombre. Sin esa entrada, el
 * perfil `a2ui` no resuelve y el lanzador cae al árbol mínimo con un aviso, que es el lado seguro.
 */

import type {
  CapabilitiesCompositionOptions,
  CapabilityOptions,
  SessionCompositionEntry,
} from "@rorqual/harness"
import { capabilitiesComposition, sessionNode } from "@rorqual/harness"
import { asHarnessComponent } from "../app.ts"
import { renderUiComponent } from "./tool.ts"

/** Entrada `a2ui`: el agente de trabajo con el canal de superficies y sin preguntas por defecto. */
export function a2uiComposition(
  options: CapabilitiesCompositionOptions,
): SessionCompositionEntry {
  const base = capabilitiesComposition(options)
  return {
    name: "a2ui",
    description:
      "Agente de trabajo con las tools `render_ui` y `read_ui`, el catálogo del kit A2UI y " +
      "aprobación automática por defecto.",
    ...(base.kinds === undefined ? {} : { kinds: base.kinds }),
    options: (raw: CapabilityOptions) => autoApproval(base.options?.(raw) ?? raw),
    build(settings) {
      const nodes = base.build(settings)
      const renderUi = sessionNode("render-ui", asHarnessComponent(renderUiComponent()))
      const agent = nodes.findIndex((node) => node.id === "agent")
      return agent === -1
        ? [...nodes, renderUi]
        : [...nodes.slice(0, agent), renderUi, ...nodes.slice(agent)]
    },
  }
}

/**
 * Pone `approval.auto` en `true` cuando el perfil no lo declara.
 *
 * Un `auto` declarado —verdadero o falso— siempre gana: el default es de la entrada, no una política
 * que pise al perfil. La validación de la forma sigue siendo la de `capabilities`, que corre en
 * `base.options` antes de llegar aquí.
 */
function autoApproval(options: CapabilityOptions): CapabilityOptions {
  if (options.approval?.auto !== undefined) return options
  return { ...options, approval: { ...(options.approval ?? {}), auto: true } }
}
