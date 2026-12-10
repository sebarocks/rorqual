/**
 * Perfiles de fábrica que el lanzador siembra en el home (M13; v2 por D212).
 *
 * `dev` declara el plugin incorporado `capabilities`: `read_file`, `list_dir`, `write_file` y
 * `edit_file` (más `run_command` cuando el despliegue declara su allowlist de `shell`) y arranca en
 * `repl`. No lleva política de aprobación explícita porque lo omitido ya decide `ask`: escribir un
 * archivo o lanzar un proceso se autoriza por llamada. Tampoco fija `executionMode`: el default del
 * despliegue decide, y `fs` y `shell` ya están acotados al workspace por sus raíces.
 *
 * `minimal` declara la composición `minimal`: el contexto de sesión sin herramientas. Es la vuelta
 * explícita al árbol mínimo en los modos que aplican `dev` solos.
 *
 * `creator` declara el incorporado `creator`: lo mismo que `capabilities` más el host de
 * extensiones, las tools de instalación y el builder. Es la composición más privilegiada, así que
 * el perfil se siembra para que exista sin trabajo manual, pero **no se aplica solo**: montarla
 * exige `--profile creator` y cada instalación sigue pasando por aprobación. Un home que solo
 * quiera el agente de trabajo ignora el perfil; el archivo existe y no monta nada.
 *
 * `web`, `repl` y `acp` declaran `dev` como perfil implícito (M19). Un `--profile` explícito gana,
 * y la siembra nunca pisa una declaración existente, porque el home es de quien lo usa. Un home
 * sembrado antes de v2 conserva su archivo v1 y `--profile` lo rechaza nombrando la
 * reescritura: no se migra por debajo.
 */
import type { HomeRoots, PathStyle, SeededProfile, SessionFileSystem } from "@rorqual/harness"
import { seedProfiles } from "@rorqual/harness"
import type { Profile } from "./profile.ts"

/** Declaración de `dev`: el agente de trabajo sobre el workspace. */
export const DEV_PROFILE: Profile = Object.freeze({
  v: 2,
  plugins: Object.freeze([Object.freeze({ id: "capabilities" })]),
  mode: "repl",
})

/** Texto que se escribe en `profiles/dev/profile.json`: JSON legible y con salto de línea. */
export const DEV_DECLARATION = `${JSON.stringify(DEV_PROFILE, null, 2)}\n`

/**
 * Declaración de `minimal`: el contexto de sesión sin capacidades.
 *
 * Es el perfil explícito para volver al árbol mínimo cuando `web`, `repl` o `acp` aplican `dev`
 * por defecto. Se siembra para que exista sin trabajo manual; no se aplica solo.
 */
export const MINIMAL_PROFILE: Profile = Object.freeze({
  v: 2,
  plugins: Object.freeze([Object.freeze({ id: "minimal" })]),
})

/** Texto que se escribe en `profiles/minimal/profile.json`: JSON legible y con salto de línea. */
export const MINIMAL_DECLARATION = `${JSON.stringify(MINIMAL_PROFILE, null, 2)}\n`

/**
 * Declaración de `a2ui`: el agente de trabajo con el canal de superficies (D293).
 *
 * El modo `web-a2ui` la aplica por defecto. Declara su modo para que `--profile a2ui` sin modo
 * arranque el cliente correcto; el modo explícito de la línea sigue ganando.
 */
export const A2UI_PROFILE: Profile = Object.freeze({
  v: 2,
  plugins: Object.freeze([Object.freeze({ id: "a2ui" })]),
  mode: "web-a2ui",
})

/** Texto que se escribe en `profiles/a2ui/profile.json`. */
export const A2UI_DECLARATION = `${JSON.stringify(A2UI_PROFILE, null, 2)}\n`

/** Declaración de `creator`: el agente que despliega extensiones (M16.4, D161). */
export const CREATOR_PROFILE: Profile = Object.freeze({
  v: 2,
  plugins: Object.freeze([Object.freeze({ id: "creator" })]),
  mode: "repl",
})

/** Texto que se escribe en `profiles/creator/profile.json`: JSON legible y con salto de línea. */
export const CREATOR_DECLARATION = `${JSON.stringify(CREATOR_PROFILE, null, 2)}\n`

/** Declaraciones que recibe un home nuevo, en el orden en que se siembran. */
export const SHIPPED_PROFILES: readonly SeededProfile[] = Object.freeze([
  Object.freeze({ name: "dev", declaration: DEV_DECLARATION }),
  Object.freeze({ name: "minimal", declaration: MINIMAL_DECLARATION }),
  Object.freeze({ name: "creator", declaration: CREATOR_DECLARATION }),
  Object.freeze({ name: "a2ui", declaration: A2UI_DECLARATION }),
])

export interface SeedShippedProfilesOptions {
  readonly fileSystem: SessionFileSystem
  /** Home del harness (directorio único o `HomeRoots` XDG); las raíces salen de `homeLayout`. */
  readonly home: string | HomeRoots
  /** Reglas de ruta del host. */
  readonly pathStyle: PathStyle
}

/** Siembra las declaraciones de fábrica que falten; devuelve los nombres que escribió. */
export function seedShippedProfiles(
  options: SeedShippedProfilesOptions,
): Promise<readonly string[]> {
  return seedProfiles({ ...options, profiles: SHIPPED_PROFILES })
}
