/**
 * Estado del prompt como proyección del transcript (M8).
 *
 * El prompt no es un string que vive en el request: son mensajes `system` con secciones nombradas
 * que se replegan en orden. Este módulo es la parte pura —fold, render, diff y orden— que comparten
 * el servicio de prompt, el store, el proveedor y el replay. No conoce sesiones ni hosts: recibe
 * mensajes y devuelve datos.
 *
 * El formato es el de pi: el primer mensaje `system` declara las secciones completas y los
 * siguientes son parches por nombre; `null` retira una sección. Un mensaje con `content` aporta
 * prosa adicional en orden, así que el fold conserva tanto el texto como las secciones.
 */
import type { Message, PromptSection } from "./contracts.ts"

/** Nombres de sección válidos: minúsculas, dígitos, guion y guion bajo, sin empezar por dígito. */
const SECTION_NAME = /^[a-z][a-z0-9_-]*$/

/**
 * Posiciones de las secciones que el harness conoce (M8).
 *
 * Es una tabla central —como `SECTION_ORDERS` de DSH— para que los plugins elijan su sitio sin
 * inventar números y para que el orden no dependa del orden de montaje. Un plugin que no encaje en
 * una posición conocida usa un número libre a su criterio; los empates se resuelven por nombre.
 */
export const PROMPT_ORDERS = Object.freeze({
  /** Identidad del harness: va primero y sin etiqueta. */
  IDENTITY: -1000,
  /** Persona o instrucciones de despliegue que reemplazan la identidad. */
  PERSONA: -900,
  /** Reglas de comportamiento y guías condicionadas por tools. */
  RULES: -800,
  /** Instrucciones del proyecto (AGENTS.md/CLAUDE.md). */
  INSTRUCTIONS: 100,
  /** Catálogo de skills disponibles (M24): nombre y descripción, nunca el cuerpo. */
  SKILLS: 200,
  /** Contenido de extensiones y secciones de usuario. */
  EXTENSION: 1000,
})

/**
 * Posiciones de los contextos durables (M8).
 *
 * Un contexto es un mensaje `user` con `source`; su `order` decide el orden de emisión entre
 * contextos, no el del prompt. La tabla deja sitio a plugins de despliegue sin inventar números.
 */
export const PROMPT_CONTEXT_ORDERS = Object.freeze({
  /** Entorno de la sesión: workspace, modo y fecha. */
  ENVIRONMENT: 100,
  /** Contenido de extensiones y contextos de usuario. */
  EXTENSION: 1000,
})

/** Valida el nombre de una sección y falla cerrado si no puede usarse como clave. */
export function readSectionName(value: unknown): string {
  if (typeof value !== "string" || !SECTION_NAME.test(value)) {
    throw new TypeError(`invalid prompt section name: ${String(value)}`)
  }
  return value
}

/** `true` si el nombre puede usarse como sección o contribución del prompt. */
export function isSectionName(value: unknown): boolean {
  return typeof value === "string" && SECTION_NAME.test(value)
}

/** Estado replegado del prompt: prosa acumulada y secciones en orden de primera aparición. */
export interface PromptState {
  /** Prosa aportada por los mensajes `system` con `content`, en orden. */
  readonly content: string
  /** Secciones vigentes, en orden de primera aparición. */
  readonly sections: readonly { readonly name: string; readonly text: string }[]
}

/**
 * Repliega todos los mensajes `system` de un transcript.
 *
 * El orden de las secciones es el de su primera aparición: un parche posterior cambia el texto pero
 * no mueve la sección, que es lo que mantiene estable el prefijo del prompt. Los mensajes que no son
 * `system` se ignoran.
 */
export function replayPrompt(messages: readonly Message[]): PromptState {
  const content: string[] = []
  const sections = new Map<string, string>()
  for (const message of messages) {
    if (message.role !== "system") continue
    if (message.content.length > 0) content.push(message.content)
    for (const [name, value] of Object.entries(message.sections ?? {})) {
      readSectionName(name)
      if (value === null) sections.delete(name)
      else if (typeof value === "string") sections.set(name, value)
      else throw new TypeError(`invalid prompt section value for "${name}"`)
    }
  }
  return {
    content: content.join("\n\n"),
    sections: [...sections.entries()].map(([name, text]) => ({ name, text })),
  }
}

/** Renderiza una sección: con etiqueta `<name>` salvo que pida lo contrario. */
export function renderPromptSection(
  section: { readonly name: string; readonly tag?: boolean },
  text: string,
): string {
  if (section.tag === false) return text
  return `<${section.name}>\n${text}\n</${section.name}>`
}

/**
 * Renderiza el prompt completo a partir de un estado ya replegado.
 *
 * Las secciones de `PromptState` llegan **ya renderizadas** desde el log: el servicio de prompt las
 * envuelve en su etiqueta al confirmarlas, de modo que el proveedor y el replay no necesitan saber
 * si una sección llevaba etiqueta. Lo único que queda por hacer aquí es unir.
 */
export function renderPrompt(state: PromptState): string {
  const parts: string[] = []
  if (state.content.length > 0) parts.push(state.content)
  for (const section of state.sections) parts.push(section.text)
  return parts.filter((part) => part.length > 0).join("\n\n")
}

/**
 * Diferencias entre el prompt vigente y el deseado, como parche de secciones.
 *
 * `undefined` cuando no hay nada que cambiar: es lo que hace idempotente a `prepare()` y evita
 * apuntar mensajes `system` vacíos. Una sección que deja de estar se retira con `null`.
 */
export function diffPromptSections(
  previous: readonly { readonly name: string; readonly text: string }[],
  desired: readonly { readonly name: string; readonly text: string }[],
): Record<string, string | null> | undefined {
  const patch: Record<string, string | null> = {}
  const previousByName = new Map(previous.map((section) => [section.name, section.text]))
  for (const section of desired) {
    if (previousByName.get(section.name) !== section.text) patch[section.name] = section.text
  }
  for (const section of previous) {
    if (!desired.some((candidate) => candidate.name === section.name)) patch[section.name] = null
  }
  return Object.keys(patch).length > 0 ? patch : undefined
}

/** Ordena secciones por `order` y, en empate, por nombre. */
export function sortPromptSections(
  sections: readonly PromptSection[],
): readonly PromptSection[] {
  return [...sections].sort((left, right) =>
    left.order - right.order || left.name.localeCompare(right.name)
  )
}

/** Convierte las secciones registradas en pares nombre/texto ya renderizados y ordenados. */
export function renderSections(
  sections: readonly PromptSection[],
): readonly { readonly name: string; readonly order: number; readonly text: string }[] {
  return sortPromptSections(sections).map((section) => {
    const name = readSectionName(section.name)
    const raw = typeof section.text === "function" ? section.text() : section.text
    return { name, order: section.order, text: renderPromptSection(section, raw) }
  })
}
