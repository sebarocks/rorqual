/**
 * Superficie del perfil para los modos con carrier (M19, D182).
 *
 * Un artefacto con `mount: "profile"` corre una sola vez por proceso, en el árbol del proceso y
 * hermano de las sesiones (S3-lite). Los modos con superficie —`serve` y `web`— montan el host
 * después del carrier, que es la key que el artefacto inyecta para registrar rutas.
 *
 * Sin perfil seleccionado no hay artefactos que montar; sin store, un despliegue sin home tampoco
 * los tiene. En los dos casos el modo arranca sin superficie de perfil, que es el comportamiento
 * anterior a M19.
 */
import type { Component } from "@rorqual/stroma"
import { profileExtensionHostComponent } from "@rorqual/harness"
import type { LauncherPorts, LaunchPlan, Selection } from "./contracts.ts"

/** Componentes de superficie del perfil seleccionado, listos para montar tras el carrier. */
export function profileSurfaceComponents(
  ports: LauncherPorts,
  selection: Selection,
  plan?: LaunchPlan,
): readonly Component[] {
  if (selection.source.kind !== "profile" || ports.extensionStore === undefined) return []
  return [
    profileExtensionHostComponent({
      store: ports.extensionStore,
      profile: selection.source.name,
      logger: (line) => ports.output(line),
      ...(plan === undefined ? {} : { plan: plan.closure }),
    }),
  ]
}
