/**
 * Servicio de prompt (M8).
 *
 * Publica el registro del prompt de la sesión y su confirmación durable. Cualquier componente del
 * árbol de la sesión —incluidas las extensiones que genera el propio agente— puede registrar una
 * sección o un contexto; la retirada se atribuye a la fiber del componente cediendo el inverso como
 * etapa de su efecto, igual que `tools.register` (D87).
 *
 * El prompt no viaja en el request: se apoda al `.jsonl` como mensajes `system` con parches de
 * secciones por nombre, y el proveedor los colapsa al construir la petición. Así el prompt es
 * durable, replayable y compartido por todos los transportes sin un registro nuevo de formato.
 *
 * Los contextos durables son mensajes `user` con `source`: permiten refrescar la fecha o el entorno
 * sin reescribir el system prompt, y el contexto derivado conserva solo la última contribución de
 * cada nombre.
 */
import type { Component } from "@rorqual/stroma"
import type {
  Message,
  PromptContribution,
  PromptSection,
  PromptService,
  PromptSnapshot,
  Session,
} from "../contracts.ts"
import {
  diffPromptSections,
  PROMPT_ORDERS,
  readSectionName,
  renderPrompt,
  renderSections,
  replayPrompt,
} from "../prompt.ts"

const DEFAULT_IDENTITY =
  "You are an AI agent powered by Rorqual, a host-free agent harness. Help the user by using the available tools when they are needed, and answer with the result."

export interface PromptOptions {
  /**
   * Identidad del harness. `false` la omite para que la aporte un componente de despliegue.
   * Por defecto, una identidad mínima de Rorqual.
   */
  readonly identity?: string | false
  /**
   * Persona de despliegue. Si se declara, **sustituye** la identidad por defecto: es el punto de
   * personalización del producto, como el `personaPrefix` de DSH o `SYSTEM.md` de pi.
   */
  readonly persona?: string
  /** Reglas de comportamiento; texto fijo o función evaluada en cada ensamblado. */
  readonly rules?: string | (() => string)
  /** Secciones adicionales del despliegue, en el orden que declaren. */
  readonly sections?: readonly PromptSection[]
}

/**
 * Publica `prompt` en el árbol de la sesión.
 *
 * Las opciones se validan al construir el componente (D88), no en la primera ejecución. El estado
 * del registro nace en cada `apply`, porque el store reutiliza el mismo `Component` para todas las
 * sesiones.
 */
export function promptComponent(options: PromptOptions = {}): Component {
  const identity = options.identity ?? DEFAULT_IDENTITY
  const persona = options.persona
  const rules = options.rules
  const extra = options.sections ?? []
  validateSectionList(extra)

  return {
    inject: ["session"],
    provide: ["prompt"],
    apply: async function* (ctx) {
      const session = ctx.session as Session
      const sections = new Map<string, PromptSection>()
      const contributions = new Map<string, PromptContribution>()

      const registerSection = (section: PromptSection): () => void => {
        const name = readSectionName(section.name)
        if (!Number.isFinite(section.order)) {
          throw new TypeError(`prompt section "${name}" order must be a finite number`)
        }
        if (typeof section.text !== "string" && typeof section.text !== "function") {
          throw new TypeError(`prompt section "${name}" text must be a string or a function`)
        }
        if (sections.has(name)) {
          throw new Error(`Duplicate prompt section: ${name}`)
        }
        sections.set(name, section)
        let removed = false
        return () => {
          if (removed) return
          removed = true
          sections.delete(name)
        }
      }

      const registerContribution = (contribution: PromptContribution): () => void => {
        const name = readSectionName(contribution.name)
        if (!Number.isFinite(contribution.order)) {
          throw new TypeError(`prompt context "${name}" order must be a finite number`)
        }
        if (typeof contribution.text !== "function") {
          throw new TypeError(`prompt context "${name}" text must be a function`)
        }
        if (contributions.has(name)) {
          throw new Error(`Duplicate prompt context: ${name}`)
        }
        contributions.set(name, contribution)
        let removed = false
        return () => {
          if (removed) return
          removed = true
          contributions.delete(name)
        }
      }

      // Secciones que aporta el propio servicio. La persona reemplaza a la identidad, como el
      // `customPrompt` de pi: declarar las dos sería un prompt ambiguo.
      if (persona !== undefined) {
        registerSection({
          name: "persona",
          order: PROMPT_ORDERS.PERSONA,
          text: persona,
          tag: false,
        })
      } else if (identity !== false) {
        registerSection({
          name: "identity",
          order: PROMPT_ORDERS.IDENTITY,
          text: identity,
          tag: false,
        })
      }
      if (rules !== undefined) {
        registerSection({ name: "rules", order: PROMPT_ORDERS.RULES, text: rules })
      }
      for (const section of extra) registerSection(section)

      const currentSections = () => renderSections([...sections.values()])
      const currentContributions = () =>
        [...contributions.values()]
          .sort((left, right) => left.order - right.order || left.name.localeCompare(right.name))
          .map((contribution) => ({
            name: contribution.name,
            order: contribution.order,
            text: contribution.text(),
          }))

      const service: PromptService = {
        section: registerSection,
        context: registerContribution,
        async prepare() {
          // Secciones: diff contra el fold del historial completo. El transcript es la autoridad,
          // así que reabrir una sesión no duplica el prompt.
          const desired = currentSections()
          const state = replayPrompt(session.messages())
          const patch = diffPromptSections(state.sections, desired)
          if (patch !== undefined) {
            await session.append({ role: "system", content: "", sections: patch })
          }

          // Contextos: se comparan contra el contexto efectivo del modelo (que ya conserva solo la
          // última contribución de cada `source`) y se vuelven a apodar si faltan o cambiaron.
          const context = session.context?.() ?? session.messages()
          const latest = latestContributions(context)
          for (const contribution of currentContributions()) {
            if (latest.get(contribution.name) === contribution.text) continue
            await session.append({
              role: "user",
              content: contribution.text,
              source: contribution.name,
            })
          }
        },
        snapshot(): PromptSnapshot {
          const wanted = currentSections()
          return {
            sections: wanted,
            contributions: currentContributions(),
            text: renderPrompt({ content: "", sections: wanted }),
          }
        },
      }

      yield ctx.provide("prompt", service)
    },
  }
}

/** Última contribución de cada `source` en el contexto, para no repetir mensajes ya vigentes. */
function latestContributions(messages: readonly Message[]): Map<string, string> {
  const latest = new Map<string, string>()
  for (const message of messages) {
    if (message.role !== "user" || message.source === undefined) continue
    latest.set(message.source, message.content)
  }
  return latest
}

/** Valida la lista de secciones adicionales al construir; un defecto se ve en la composición. */
function validateSectionList(sections: readonly PromptSection[]): void {
  const seen = new Set<string>()
  for (const section of sections) {
    const name = readSectionName(section.name)
    if (seen.has(name)) throw new Error(`Duplicate prompt section: ${name}`)
    seen.add(name)
    if (!Number.isFinite(section.order)) {
      throw new TypeError(`prompt section "${name}" order must be a finite number`)
    }
  }
}
