/**
 * Perfil de fábrica que el lanzador siembra en el home (M13).
 *
 * `dev` elige la composición `capabilities`: `read_file`, `list_dir`, `write_file` y `edit_file`
 * (más `run_command` cuando el despliegue declara su allowlist de `shell`) y arranca en `repl`. No
 * lleva política de aprobación explícita porque lo omitido ya decide `ask`: escribir un archivo o
 * lanzar un proceso se autoriza por llamada. Tampoco fija `executionMode`: los hosts de hoy no
 * aportan backend de sandbox y solo `full` se resuelve, mientras `fs` y `shell` ya están acotados
 * al workspace por sus raíces.
 *
 * El perfil **no se aplica solo**: sin `--profile dev` el arranque sigue siendo la composición
 * `default`. Sembrarlo es una comodidad del home, no un cambio de precedencia; y la siembra nunca
 * pisa una declaración existente, porque el home es de quien lo usa.
 */
import type { PathStyle, SeededProfile, SessionFileSystem } from "@rorqual/harness"
import { seedProfiles } from "@rorqual/harness"
import type { Profile } from "./profile.ts"

/** Declaración de `dev`: el agente de trabajo sobre el workspace. */
export const DEV_PROFILE: Profile = Object.freeze({
  v: 1,
  composition: "capabilities",
  mode: "repl",
})

/** Texto que se escribe en `profiles/dev/profile.json`: JSON legible y con salto de línea. */
export const DEV_DECLARATION = `${JSON.stringify(DEV_PROFILE, null, 2)}\n`

/** Declaraciones que recibe un home nuevo, en el orden en que se siembran. */
export const SHIPPED_PROFILES: readonly SeededProfile[] = Object.freeze([
  Object.freeze({ name: "dev", declaration: DEV_DECLARATION }),
])

export interface SeedShippedProfilesOptions {
  readonly fileSystem: SessionFileSystem
  /** Home del harness, ya absoluto; las raíces salen de `homeLayout`. */
  readonly home: string
  /** Reglas de ruta del host. */
  readonly pathStyle: PathStyle
}

/** Siembra las declaraciones de fábrica que falten; devuelve los nombres que escribió. */
export function seedShippedProfiles(
  options: SeedShippedProfilesOptions,
): Promise<readonly string[]> {
  return seedProfiles({ ...options, profiles: SHIPPED_PROFILES })
}
