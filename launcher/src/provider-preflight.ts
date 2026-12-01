/** Validación común para impedir sesiones web sin un default utilizable. */
import { HarnessError, type ModelRef, type ProviderAdmin } from "@rorqual/harness"

export const PROVIDER_PREFLIGHT_MESSAGE =
  "no hay un modelo por defecto utilizable: configura un proveedor con `rorqual config` " +
  "(o inicia la web con `web-basic`/`web-a2ui`), o pasa `--provider` y `--model`."

export async function requireWebDefault(
  admin: ProviderAdmin,
  chosen?: ModelRef,
): Promise<ModelRef> {
  const view = await admin.list()
  const usable = (ref: ModelRef | undefined): boolean => {
    const route = view.routes.find((item) => item.id === ref?.provider)
    return ref !== undefined && route?.readiness.state === "ready" &&
      route.models.some((model) => model.ref.model === ref.model)
  }
  if (!usable(view.default) || (chosen !== undefined && !usable(chosen))) {
    throw new HarnessError("invalid_input", PROVIDER_PREFLIGHT_MESSAGE)
  }
  return chosen ?? view.default!
}
