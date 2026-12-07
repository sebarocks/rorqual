/**
 * Comandos de la CLI como contrato y como componente (M17).
 *
 * El bucle no conoce ningún comando: pide la resolución a este registro y ejecuta lo que devuelve.
 * Los built-ins los aporta `coreCommandsComponent`, y cualquier otro componente —raíz, vía
 * `RootOptions.plugins`— puede añadir los suyos inyectando `commands`.
 *
 * Un comando declara los servicios que necesita (`requires`): `/help` filtra con esa lista y el
 * despacho falla cerrado si falta alguno, en vez de anunciar comandos que la composición no monta.
 */
import type { Component, Context, DependencyKey } from "@rorqual/stroma"

/** Lo que recibe un comando ya resuelto. */
export interface CommandInvocation {
  /** Nombre canónico (`/use`), aunque se haya escrito por prefijo o alias. */
  readonly name: string
  /** Argumentos sin el nombre, tal como los separó el bucle. */
  readonly args: readonly string[]
  /** Línea original ya recortada, con el nombre tal como se escribió. */
  readonly line: string
}

/**
 * Estado vivo de la CLI que un comando puede leer o cambiar.
 *
 * La selección de sesión y el cierre del bucle son estado del bucle, no del registro: el comando los
 * toca por esta superficie y no por variables globales.
 */
export interface CommandSurface {
  /** Sesión seleccionada, si hay una. */
  readonly selected: string | undefined
  /** Cambia la sesión seleccionada. */
  select(id: string | undefined): void
  /** Escribe una línea en la salida del host. */
  line(text: string): void
  /** Pide el cierre del bucle cuando el comando actual termine. */
  stop(): void
  /** Sesión que pidió una aprobación todavía pendiente, si sigue pendiente. */
  requester(approvalId: string): string | undefined
  /**
   * La aprobación pendiente más reciente, en orden de llegada.
   *
   * Es la que la CLI acaba de anunciar. `/approve` y `/deny` la usan cuando no se escribe un id.
   */
  latestApproval(): { readonly id: string; readonly sessionId: string } | undefined
  /**
   * Olvida una solicitud que este cliente acaba de resolver.
   *
   * El evento `approval.resolved` también la retira, pero llega después de la auditoría: sin este
   * olvido inmediato, una respuesta seguida de otra vería como pendiente la que ya se contestó.
   */
  forgetApproval(approvalId: string): void
  /** Líneas encoladas para la sesión seleccionada (M17b); `0` si no hay ninguna. */
  readonly queued: number
  /**
   * Vacía la cola de la sesión seleccionada y devuelve cuántas líneas descartó.
   *
   * `/cancel` la usa: cancelar un run y seguir con lo encolado convertiría el cancelar en un «sigue
   * con lo siguiente».
   */
  discardQueue(): number
}

/** Un comando declarado por un componente. */
export interface CliCommand {
  /** Nombre canónico, con barra: `/new`. */
  readonly name: string
  /** Nombres alternativos, con barra. */
  readonly aliases?: readonly string[]
  /** Una línea de descripción para `/help`. */
  readonly description: string
  /** Forma de uso, si lleva argumentos: `/use <id>`. */
  readonly usage?: string
  /**
   * Keys que el comando necesita.
   *
   * `/help` lo oculta si alguna falta y el bucle lo rechaza antes de ejecutarlo. Los servicios de
   * sesión (`approval`, `compaction`) no se declaran aquí: se resuelven al abrir la sesión.
   */
  readonly requires?: readonly DependencyKey[]
  /** Cuerpo del comando. Un fallo lo reporta el bucle y no cierra la CLI. */
  readonly run: (
    ctx: Context,
    invocation: CommandInvocation,
    surface: CommandSurface,
  ) => void | Promise<void>
}

/** Resultado de resolver una línea de comando. */
export type CommandResolution =
  | { readonly kind: "found"; readonly command: CliCommand; readonly invocation: CommandInvocation }
  | { readonly kind: "ambiguous"; readonly candidates: readonly CliCommand[] }
  | { readonly kind: "unknown" }

/** Registro de comandos; lo provee `commandsComponent`. */
export interface Commands {
  /** Añade un comando y devuelve su inverso. Falla con `TypeError` si el nombre ya existe. */
  add(command: CliCommand): () => void
  /** Comandos en orden de registro. */
  list(): readonly CliCommand[]
  /**
   * Resuelve una línea que empieza por `/`.
   *
   * Gana el nombre exacto; si no, un alias exacto; si no, un prefijo único sobre nombres y alias.
   * Un prefijo con más de un candidato no elige por su cuenta: devuelve `ambiguous`.
   */
  resolve(line: string): CommandResolution
}

const COMMAND_NAME = /^\/[a-z][a-z0-9-]*$/i

/** Valida la forma de un comando antes de registrarlo. */
function validate(command: CliCommand): void {
  if (typeof command !== "object" || command === null) {
    throw new TypeError("a command must be an object")
  }
  if (!COMMAND_NAME.test(command.name)) {
    throw new TypeError(`invalid command name: ${String(command.name)}`)
  }
  for (const alias of command.aliases ?? []) {
    if (!COMMAND_NAME.test(alias)) throw new TypeError(`invalid command alias: ${String(alias)}`)
  }
  if (typeof command.description !== "string" || command.description.length === 0) {
    throw new TypeError(`command ${command.name} requires a description`)
  }
  if (command.usage !== undefined && !command.usage.startsWith("/")) {
    throw new TypeError(`command ${command.name} usage must start with "/"`)
  }
  if ((command.aliases ?? []).includes(command.name)) {
    throw new TypeError(`command ${command.name} cannot alias itself`)
  }
  for (const key of command.requires ?? []) {
    if (typeof key !== "string" || key.length === 0) {
      throw new TypeError(`command ${command.name} declares an invalid required key`)
    }
  }
  if (typeof command.run !== "function") {
    throw new TypeError(`command ${command.name} requires a run function`)
  }
}

/** Componente que provee el registro vacío; los comandos los añade quien los declara. */
export function commandsComponent(): Component {
  return {
    inject: [],
    provide: ["commands"],
    apply: async function* (ctx) {
      const commands = new Map<string, CliCommand>()
      const aliases = new Map<string, CliCommand>()

      const registry: Commands = {
        add(command) {
          validate(command)
          const names = [command.name, ...(command.aliases ?? [])]
          for (const name of names) {
            if (commands.has(name) || aliases.has(name)) {
              throw new TypeError(`command ${name} is already registered`)
            }
          }
          commands.set(command.name, command)
          for (const alias of command.aliases ?? []) aliases.set(alias, command)
          let removed = false
          return () => {
            if (removed) return
            removed = true
            commands.delete(command.name)
            for (const alias of command.aliases ?? []) aliases.delete(alias)
          }
        },
        list: () => [...commands.values()],
        resolve(line) {
          const [written, ...args] = line.trim().split(/\s+/)
          if (written === undefined || !written.startsWith("/")) return { kind: "unknown" }
          const exact = commands.get(written) ?? aliases.get(written)
          if (exact !== undefined) {
            return {
              kind: "found",
              command: exact,
              invocation: { name: exact.name, args, line: line.trim() },
            }
          }
          const matches = new Set<CliCommand>()
          for (const [name, command] of [...commands, ...aliases]) {
            if (name.startsWith(written)) matches.add(command)
          }
          const candidates = [...matches]
          if (candidates.length === 0) return { kind: "unknown" }
          if (candidates.length > 1) return { kind: "ambiguous", candidates }
          const [command] = candidates
          return {
            kind: "found",
            command,
            invocation: { name: command.name, args, line: line.trim() },
          }
        },
      }

      yield ctx.provide("commands", registry)
    },
  }
}
