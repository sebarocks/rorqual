/**
 * Plugin de contexto: entorno de la sesión (M8).
 *
 * Aporta workspace, modo de ejecución y fecha como **contexto durable**: un mensaje `user` con
 * `source: "environment"` que el servicio de prompt refresca cuando cambia y que el contexto del
 * modelo conserva solo en su última versión. Es el equivalente de `time-context` de DSH: lo volátil
 * no reescribe el system prompt y, tras una compactación, el plugin lo vuelve a emitir.
 */
import type { Component } from "@rorqual/stroma"
import type { PromptService } from "../contracts.ts"
import { PROMPT_CONTEXT_ORDERS } from "../prompt.ts"
import type { SessionConfig } from "../sessions.ts"

export interface EnvironmentOptions {
  /** Reloj del contexto. Inyectable para que el replay y las pruebas sean deterministas. */
  readonly now?: () => Date
  /** Incluye la fecha UTC. Por defecto `true`. */
  readonly date?: boolean
  /** Incluye el workspace de la cabecera. Por defecto `true`. */
  readonly workspace?: boolean
  /** Incluye el modo de ejecución validado. Por defecto `true`. */
  readonly mode?: boolean
}

/** Publica el contexto `environment` en la sesión; sin `prompt` no hace nada (composición mínima). */
export function environmentContextComponent(options: EnvironmentOptions = {}): Component {
  const now = options.now ?? (() => new Date())
  const includeDate = options.date ?? true
  const includeWorkspace = options.workspace ?? true
  const includeMode = options.mode ?? true

  return {
    inject: ["prompt"],
    provide: [],
    apply: async function* (ctx, config) {
      const session = config as SessionConfig
      const prompt = ctx.get("prompt") as PromptService
      const text = (): string => {
        const lines = ["<environment>"]
        if (includeWorkspace) {
          lines.push(`Workspace: ${session.workspace ?? "(unknown)"}`)
        }
        if (includeMode) lines.push(`Execution mode: ${session.containment.mode}`)
        if (includeDate) lines.push(`Today: ${now().toISOString().slice(0, 10)} (UTC)`)
        lines.push("</environment>")
        return lines.join("\n")
      }

      yield prompt.context({
        name: "environment",
        order: PROMPT_CONTEXT_ORDERS.ENVIRONMENT,
        text,
      })
    },
  }
}
