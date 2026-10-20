import type { Component } from "../runtime/component.ts"
import { ErrorCode, StromaError } from "../runtime/errors.ts"
import { normalizeComponent } from "./normalize-component.ts"

/**
 * Importa un módulo por su URL.
 *
 * Es inyectable para poder probar el loader sin tocar el sistema de ficheros y para admitir
 * políticas de importación distintas (por ejemplo, un registro en memoria). El importador por
 * defecto es el `import()` dinámico del host, que el núcleo no nombra.
 */
export type ModuleImporter = (url: string) => Promise<unknown>

/**
 * Importa y normaliza el componente de un módulo.
 *
 * Un fallo de importación se envuelve en un `StromaError` con `IMPORT_FAILED` y conserva el error
 * original como `cause`, para que el loader pueda reportarlo sin perder el diagnóstico.
 */
export async function importComponent(url: string, importer: ModuleImporter): Promise<Component> {
  let module: unknown
  try {
    module = await importer(url)
  } catch (error) {
    throw new StromaError(ErrorCode.IMPORT_FAILED, url, { cause: error })
  }
  return await normalizeComponent(module)
}
