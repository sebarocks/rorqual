/**
 * Comandos built-in de la CLI (M17).
 *
 * Antes vivían en un `if`/`else if` dentro del bucle; ahora son una tabla que `coreCommandsComponent`
 * registra en `commands`. El bucle quedó reducido a leer, resolver y despachar, y `/help` se deriva
 * de esta misma tabla —con `requires`— así que no puede anunciar un comando que la composición no
 * monta.
 */
import type { Component, Context } from "@rorqual/stroma"
import type { ApprovalRuleStore, ApprovalScope, Llm } from "./contracts.ts"
import type { CliCommand, CommandInvocation, CommandSurface } from "./commands.ts"
import { type ApprovalVerdict, resolveApproval } from "./approval-answers.ts"
import { renderSkillActivation } from "./capabilities/skills.ts"
import { formatMessage, preview } from "./presenter.ts"

/** `true` si el componente puede ofrecer todos los servicios que el comando declara. */
function available(ctx: Context, command: CliCommand): boolean {
  return (command.requires ?? []).every((key) => ctx.get(key, false) !== undefined)
}

const NEW: CliCommand = {
  name: "/new",
  description: "Create a session and select it",
  requires: ["sessionStore"],
  run: async (ctx, _invocation, surface) => {
    const session = await ctx.sessionStore.create()
    surface.select(session.id)
    surface.line(`Created session ${session.id}`)
    const containment = ctx.sessionStore.view(session.id)?.containment
    if (containment) {
      surface.line(
        `Containment: ${containment.mode} (${containment.enforcement}, backend ${containment.backend})`,
      )
    }
  },
}

const SESSIONS: CliCommand = {
  name: "/sessions",
  description: "List sessions grouped by workspace",
  requires: ["sessionStore"],
  run: (ctx, _invocation, surface) => {
    // La agrupación es la vista del transporte (M6); la CLI la muestra con una cabecera por
    // workspace y deja «sin agrupar» al final.
    for (const group of ctx.sessionStore.groups()) {
      surface.line(`[${group.workspace ?? "sin agrupar"}]`)
      for (const session of group.sessions) {
        surface.line(
          `${session.id === surface.selected ? "* " : "  "}${session.id} ${session.createdAt}`,
        )
      }
    }
  },
}

const USE: CliCommand = {
  name: "/use",
  usage: "/use <id>",
  description: "Select a session by id",
  requires: ["sessionStore"],
  run: (ctx, invocation, surface) => {
    const id = invocation.args[0]
    // `list()` es metadata: comprobar que la sesión existe no monta su árbol.
    if (!id || !ctx.sessionStore.list().some((session) => session.id === id)) {
      surface.line("Session not found. Use /sessions.")
    } else {
      surface.select(id)
      surface.line(`Using session ${id}`)
    }
  },
}

const CONTAINMENT: CliCommand = {
  name: "/containment",
  description: "Show the execution mode of the selected session",
  requires: ["sessionStore"],
  run: (ctx, _invocation, surface) => {
    // La vista no monta la sesión: abrirla aquí fallaría igual con un modo que este binario no
    // aplica, y el reporte ya se puede leer sin materializarla.
    const view = surface.selected ? ctx.sessionStore.view(surface.selected) : undefined
    if (!view) surface.line("No active session. Use /new or send a message.")
    else if (view.containment === undefined) {
      surface.line(
        `Execution mode "${view.mode}" is not available in this composition; opening the session fails closed.`,
      )
    } else {
      surface.line(
        `Containment: ${view.containment.mode} (${view.containment.enforcement}, backend ${view.containment.backend})`,
      )
    }
  },
}

const PROMPT: CliCommand = {
  name: "/prompt",
  description: "Show the system prompt sections",
  requires: ["sessionStore"],
  run: (ctx, _invocation, surface) => {
    const view = surface.selected ? ctx.sessionStore.view(surface.selected) : undefined
    if (!view) surface.line("No active session. Use /new or send a message.")
    else if (view.prompt === undefined) surface.line("This session has no system prompt.")
    else {
      for (const section of view.prompt.sections) {
        surface.line(`[${section.name}] ${preview(section.text, 160)}`)
      }
    }
  },
}

const COMPACT: CliCommand = {
  name: "/compact",
  usage: "/compact [instructions]",
  description: "Compact the context of the selected session",
  requires: ["sessionStore", "runManager"],
  run: async (ctx, invocation, surface) => {
    const selected = surface.selected
    if (!selected || ctx.sessionStore.view(selected) === undefined) {
      return surface.line("No active session. Use /new or send a message.")
    }
    if (ctx.runManager.active(selected) !== undefined) {
      return surface.line("Cannot compact while the session is running. Use /cancel first.")
    }
    const managed = await ctx.sessionStore.open(selected)
    const compaction = managed?.service("compaction")
    if (compaction === undefined) {
      return surface.line("This composition has no compaction service.")
    }
    const instructions = invocation.args.join(" ").trim()
    const outcome = await compaction.compact(
      instructions.length === 0 ? undefined : { instructions },
    )
    surface.line(
      `Compaction: ${outcome.status}${outcome.reason === undefined ? "" : ` (${outcome.reason})`}`,
    )
  },
}

const USAGE: CliCommand = {
  name: "/usage",
  description: "Show the token usage recorded for the session",
  requires: ["sessionStore"],
  run: (ctx, _invocation, surface) => {
    const view = surface.selected ? ctx.sessionStore.view(surface.selected) : undefined
    if (!view) surface.line("No active session. Use /new or send a message.")
    else if (view.usage === undefined) surface.line("No token usage recorded yet.")
    else {
      const usage = view.usage
      surface.line(
        `Tokens: context ~${usage.contextTokens}${
          usage.limit === undefined ? "" : ` / ${usage.limit}`
        }; input ${usage.inputTokens}; output ${usage.outputTokens}`,
      )
    }
  },
}

const HISTORY: CliCommand = {
  name: "/history",
  description: "Print the transcript of the selected session",
  requires: ["sessionStore"],
  run: (ctx, _invocation, surface) => {
    const view = surface.selected ? ctx.sessionStore.view(surface.selected) : undefined
    if (!view) surface.line("No active session. Use /new or send a message.")
    else {
      for (const message of view.messages) surface.line(formatMessage(message))
    }
  },
}

const ENTRIES: CliCommand = {
  name: "/entries",
  description: "Print the session tree with parent links",
  requires: ["sessionStore"],
  run: (ctx, _invocation, surface) => {
    // Sin `open()`: la vista del árbol no materializa la sesión.
    const selected = surface.selected
    const entries = selected ? ctx.sessionStore.entries(selected) : undefined
    if (!selected) surface.line("No active session. Use /new or send a message.")
    else if (!entries) surface.line(`Session not found: ${selected}`)
    else {
      for (const entry of entries) {
        const label = entry.message?.role ?? `operation:${entry.operation?.service}`
        const detail = entry.message?.content ?? entry.operation?.operation ?? ""
        surface.line(`${entry.id} <- ${entry.parentId ?? "-"} ${label} ${preview(detail)}`)
      }
    }
  },
}

const FORK: CliCommand = {
  name: "/fork",
  usage: "/fork [entryId]",
  description: "Fork the selected session, optionally from an entry",
  requires: ["sessionStore"],
  run: async (ctx, invocation, surface) => {
    if (!surface.selected) return surface.line("No active session. Use /new or send a message.")
    const forked = await ctx.sessionStore.fork(surface.selected, invocation.args[0])
    surface.select(forked.id)
    surface.line(`Forked session ${forked.id}`)
  },
}

const CLONE: CliCommand = {
  name: "/clone",
  description: "Clone the selected session from its last entry",
  requires: ["sessionStore"],
  run: async (ctx, _invocation, surface) => {
    if (!surface.selected) return surface.line("No active session. Use /new or send a message.")
    const forked = await ctx.sessionStore.clone(surface.selected)
    surface.select(forked.id)
    surface.line(`Forked session ${forked.id}`)
  },
}

const CANCEL: CliCommand = {
  name: "/cancel",
  description: "Cancel the active run of the selected session and empty its queue",
  requires: ["runManager"],
  run: (ctx, _invocation, surface) => {
    const selected = surface.selected
    const cancelled = selected !== undefined && ctx.runManager.cancel(selected)
    // La cola se vacía con el run: cancelar y seguir con la línea siguiente no es cancelar (T1).
    const discarded = surface.discardQueue()
    surface.line(
      cancelled ? `Cancellation requested for ${selected}` : "No active run for this session.",
    )
    if (discarded > 0) {
      surface.line(`Discarded ${discarded} queued ${discarded === 1 ? "line" : "lines"}.`)
    }
  },
}

const TOOLS: CliCommand = {
  name: "/tools",
  description: "List the tools mounted in the selected session",
  requires: ["sessionStore"],
  run: async (ctx, _invocation, surface) => {
    const session = surface.selected ? await ctx.sessionStore.open(surface.selected) : undefined
    if (!session) return surface.line("No active session. Use /new or send a message.")
    for (const tool of session.tools.list()) {
      surface.line(`${tool.name}${tool.description ? `: ${tool.description}` : ""}`)
    }
  },
}

const SKILLS: CliCommand = {
  name: "/skills",
  usage: "/skills [reload]",
  description: "List the skills of the selected session",
  requires: ["sessionStore"],
  run: async (ctx, invocation, surface) => {
    const argument = invocation.args[0]
    if (argument !== undefined && argument !== "reload") {
      return surface.line("Usage: /skills [reload]")
    }
    const selected = surface.selected
    const session = selected === undefined ? undefined : await ctx.sessionStore.open(selected)
    if (session === undefined) return surface.line("No active session. Use /new or send a message.")
    const skills = session.service("skills")
    if (skills === undefined) return surface.line("This composition has no skills service.")
    if (argument === "reload") {
      const reloaded = await skills.reload()
      surface.line(`Reloaded ${reloaded.length} ${reloaded.length === 1 ? "skill" : "skills"}.`)
    }
    const catalog = skills.list()
    if (catalog.length === 0) surface.line("No skills discovered.")
    for (const skill of catalog) {
      surface.line(`${skill.name}: ${preview(skill.description, 160)}`)
      if (skill.allowedTools !== undefined) {
        // Informativo: `allowed-tools` no exime de aprobación ni cambia la política (D230).
        surface.line(
          `  allowed-tools: ${
            skill.allowedTools.join(", ")
          } (informational; the session policy does not change)`,
        )
      }
    }
    const diagnostics = skills.diagnostics()
    if (diagnostics.length > 0) {
      surface.line("Diagnostics:")
      for (const diagnostic of diagnostics) {
        surface.line(`  ${diagnostic.level} ${diagnostic.path}: ${diagnostic.message}`)
      }
    }
  },
}

const SKILL: CliCommand = {
  name: "/skill",
  usage: "/skill <name> [instructions]",
  description: "Load a skill and start a turn with it",
  requires: ["sessionStore", "runManager"],
  run: async (ctx, invocation, surface) => {
    const [name, ...rest] = invocation.args
    if (name === undefined) return surface.line("Usage: /skill <name> [instructions]")
    const selected = surface.selected
    if (selected === undefined || ctx.sessionStore.view(selected) === undefined) {
      return surface.line("No active session. Use /new or send a message.")
    }
    // Mismo chequeo que `/compact`: un turno a medias no admite otro encima.
    if (ctx.runManager.active(selected) !== undefined) {
      return surface.line("Cannot load a skill while the session is running. Use /cancel first.")
    }
    const session = await ctx.sessionStore.open(selected)
    const skills = session?.service("skills")
    if (session === undefined || skills === undefined) {
      return surface.line("This composition has no skills service.")
    }
    const definition = await skills.get(name)
    if (definition === undefined) {
      const available = skills.list().map((skill) => skill.name)
      return surface.line(
        available.length === 0
          ? `Unknown skill: ${name}. No skills are available.`
          : `Unknown skill: ${name}. Available: ${available.join(", ")}.`,
      )
    }
    // El cuerpo entra como texto de usuario, con la misma envoltura que la tool; las instrucciones
    // de la persona van al final para que el modelo sepa qué hacer con la skill recién cargada.
    const instructions = rest.join(" ").trim()
    const input = instructions.length === 0
      ? renderSkillActivation(definition)
      : `${
        renderSkillActivation(definition)
      }\n\n<user_instructions>\n${instructions}\n</user_instructions>`
    await ctx.runManager.start(selected, input)
  },
}

const STATUS: CliCommand = {
  name: "/status",
  description: "Show the state of the selected session",
  requires: ["sessionStore"],
  run: (ctx, _invocation, surface) => {
    // Solo lectura: la vista no monta la sesión, y la cola la publica la CLI por la superficie.
    const view = surface.selected ? ctx.sessionStore.view(surface.selected) : undefined
    if (view === undefined) {
      return surface.line("No active session. Use /new or send a message.")
    }
    surface.line(`Session ${view.id}`)
    surface.line(`  status: ${view.status}`)
    surface.line(`  mode: ${view.mode}`)
    // El modelo es del proveedor montado en la raíz, no de la sesión; sin él la línea no se pinta.
    const model = (ctx.get("llm", false) as Llm | undefined)?.model
    if (model !== undefined && (model.name !== undefined || model.contextWindow !== undefined)) {
      const window = model.contextWindow === undefined ? "" : ` (${model.contextWindow} ctx)`
      surface.line(`  model: ${model.name ?? "unknown"}${window}`)
    }
    if (view.usage !== undefined) surface.line(`  tokens: context ~${view.usage.contextTokens}`)
    surface.line(`  lastSeq: ${view.lastSeq}`)
    if (view.containment !== undefined) {
      const { mode, enforcement, backend } = view.containment
      surface.line(`  containment: ${mode} (${enforcement}, backend ${backend})`)
    }
    surface.line(`  approvals: ${view.approvals.length} pending`)
    surface.line(`  queue: ${surface.queued}`)
  },
}

const APPROVALS: CliCommand = {
  name: "/approvals",
  description: "List the pending approvals of the selected session",
  requires: ["sessionStore"],
  run: (ctx, _invocation, surface) => {
    const view = surface.selected ? ctx.sessionStore.view(surface.selected) : undefined
    if (view === undefined) {
      return surface.line("No active session. Use /new or send a message.")
    }
    if (view.approvals.length === 0) return surface.line("No pending approvals.")
    // Lista sin resolver: `/approve` y `/deny` ya contestan la última sin pedir el id. El ancho de
    // `kind` se acota como el de `/help`, y el resumen se recorta para no romper el renglón.
    const kindWidth = Math.min(Math.max(...view.approvals.map(({ kind }) => kind.length)), 16)
    surface.line(`${"id".padEnd(8)} ${"kind".padEnd(kindWidth)} summary`)
    for (const request of view.approvals) {
      surface.line(
        `${request.id.slice(0, 8).padEnd(8)} ${request.kind.padEnd(kindWidth)} ${
          preview(request.summary)
        }`,
      )
    }
  },
}

const APPROVE: CliCommand = {
  name: "/approve",
  usage: "/approve [once|workspace] [reason]",
  description: "Approve the latest pending request",
  requires: ["sessionStore", "runManager"],
  run: (ctx, invocation, surface) => answer(ctx, invocation, surface, "allow"),
}

const DENY: CliCommand = {
  name: "/deny",
  usage: "/deny [once|workspace] [reason]",
  description: "Deny the latest pending request",
  requires: ["sessionStore", "runManager"],
  run: (ctx, invocation, surface) => answer(ctx, invocation, surface, "deny"),
}

/**
 * Contesta la solicitud pendiente más reciente desde un comando.
 *
 * El id no se escribe: el comando contesta la última anunciada. El ámbito y el motivo son opcionales
 * y van en ese orden, así que un motivo que empiece por «once» o «workspace» se lee como ámbito. El
 * prompt `y/n/a` usa la misma resolución (`resolveApproval`), así que ambos caminos no divergen.
 */
async function answer(
  ctx: Context,
  invocation: CommandInvocation,
  surface: CommandSurface,
  verdict: ApprovalVerdict,
): Promise<void> {
  const [first, ...rest] = invocation.args
  const scope: ApprovalScope | undefined = first === "once" || first === "workspace"
    ? first
    : undefined
  const reason = (scope === undefined ? invocation.args : rest).join(" ").trim()
  const target = surface.latestApproval()
  if (target === undefined) return surface.line("No pending approval.")
  await resolveApproval(ctx, target, {
    verdict,
    ...(scope === undefined ? {} : { scope }),
    ...(reason.length === 0 ? {} : { reason }),
  }, surface)
}

const RULES: CliCommand = {
  name: "/rules",
  description: "List the persistent approval rules",
  requires: ["approvalRules"],
  run: async (ctx, _invocation, surface) => {
    const rules = ctx.get("approvalRules", false) as ApprovalRuleStore | undefined
    if (rules === undefined) return surface.line("No persistent approval-rule store is mounted.")
    const active = await rules.list()
    if (active.length === 0) surface.line("No approval rules.")
    for (const rule of active) {
      surface.line(
        `${rule.id} ${rule.decision} ${rule.kind}${rule.tool ? ` ${rule.tool}` : ""} ${
          rule.inputDigest.slice(0, 12)
        }…`,
      )
    }
  },
}

const REVOKE: CliCommand = {
  name: "/revoke",
  usage: "/revoke <ruleId>",
  description: "Revoke a persistent approval rule",
  requires: ["approvalRules"],
  run: async (ctx, invocation, surface) => {
    const rules = ctx.get("approvalRules", false) as ApprovalRuleStore | undefined
    const ruleId = invocation.args[0]
    if (rules === undefined) return surface.line("No persistent approval-rule store is mounted.")
    if (!ruleId) return surface.line("Usage: /revoke <ruleId>")
    surface.line(
      await rules.revoke(ruleId)
        ? `Revoked approval rule ${ruleId}`
        : `Unknown approval rule: ${ruleId}`,
    )
  },
}

const DELETE: CliCommand = {
  name: "/delete",
  usage: "/delete <id>",
  description: "Delete a session",
  requires: ["sessionStore"],
  run: async (ctx, invocation, surface) => {
    const id = invocation.args[0] ?? surface.selected
    if (!id) return surface.line("No active session. Use /new or send a message.")
    if (!await ctx.sessionStore.remove(id)) return surface.line(`Session not found: ${id}`)
    if (surface.selected === id) surface.select(undefined)
    surface.line(`Deleted session ${id}`)
  },
}

const QUIT: CliCommand = {
  name: "/quit",
  description: "Close the CLI and cancel the active run",
  requires: ["runManager"],
  run: (ctx, _invocation, surface) => {
    if (surface.selected) ctx.runManager.cancel(surface.selected)
    surface.stop()
  },
}

const HELP: CliCommand = {
  name: "/help",
  description: "List the commands this composition provides",
  requires: ["commands"],
  run: (ctx, _invocation, surface) => {
    const commands = ctx.commands.list().filter((command) => available(ctx, command))
    surface.line("Commands:")
    // El ancho se acota: un uso muy largo (`/approve`) no debe empujar todas las descripciones.
    const width = Math.min(
      Math.max(...commands.map((command) => (command.usage ?? command.name).length)),
      24,
    )
    for (const command of commands) {
      surface.line(
        `  ${(command.usage ?? command.name).padEnd(width)}  ${command.description}`,
      )
    }
  },
}

/**
 * Los built-ins, en el orden en que `/help` los lista.
 *
 * `/help` va el último a propósito: lee el registro completo, incluidos los comandos que añada un
 * plugin de raíz.
 */
const CONFIG: CliCommand = {
  name: "/config",
  description: "Configure providers outside the REPL",
  run: (_ctx, _invocation, surface) => {
    surface.line("Sal de la sesión y ejecuta `rorqual config` para configurar proveedores.")
  },
}

const CORE_COMMANDS: readonly CliCommand[] = [
  NEW,
  CONFIG,
  SESSIONS,
  USE,
  HISTORY,
  ENTRIES,
  FORK,
  CLONE,
  CANCEL,
  TOOLS,
  SKILLS,
  SKILL,
  CONTAINMENT,
  USAGE,
  STATUS,
  COMPACT,
  PROMPT,
  DELETE,
  APPROVALS,
  APPROVE,
  DENY,
  RULES,
  REVOKE,
  QUIT,
  HELP,
]

/** Componente que registra los built-ins en el registro `commands`. */
export function coreCommandsComponent(): Component {
  return {
    inject: ["commands"],
    provide: [],
    apply: async function* (ctx) {
      const undo = CORE_COMMANDS.map((command) => ctx.commands.add(command))
      yield () => {
        for (const remove of undo.reverse()) remove()
      }
    },
  }
}
