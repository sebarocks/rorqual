/**
 * Comandos built-in de la CLI (M17).
 *
 * Antes vivían en un `if`/`else if` dentro del bucle; ahora son una tabla que `coreCommandsComponent`
 * registra en `commands`. El bucle quedó reducido a leer, resolver y despachar, y `/help` se deriva
 * de esta misma tabla —con `requires`— así que no puede anunciar un comando que la composición no
 * monta.
 */
import type { Component, Context } from "@stroma/core"
import type { ApprovalRuleStore, ApprovalScope } from "./contracts.ts"
import type { CliCommand } from "./commands.ts"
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
  description: "Cancel the active run of the selected session",
  requires: ["runManager"],
  run: (ctx, _invocation, surface) => {
    const selected = surface.selected
    surface.line(
      selected && ctx.runManager.cancel(selected)
        ? `Cancellation requested for ${selected}`
        : "No active run for this session.",
    )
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

const APPROVE: CliCommand = {
  name: "/approve",
  usage: "/approve <id> allow|deny [once|workspace] [reason]",
  description: "Answer a pending approval",
  requires: ["sessionStore", "runManager"],
  run: async (ctx, invocation, surface) => {
    const [id, verdict, ...rest] = invocation.args
    // `[once|workspace]` es opcional y va antes del motivo: así un motivo que empiece por «once»
    // no se confunde con el ámbito.
    const first = rest[0]
    const scope: ApprovalScope | undefined = first === "once" || first === "workspace"
      ? first
      : undefined
    if (scope !== undefined) rest.shift()
    const reason = rest.join(" ").trim()
    const sessionId = id === undefined ? undefined : surface.requester(id)
    if (id === undefined || (verdict !== "allow" && verdict !== "deny")) {
      return surface.line("Usage: /approve <id> allow|deny [once|workspace] [reason]")
    }
    if (sessionId === undefined) return surface.line(`No pending approval: ${id}`)
    // La solicitud la resuelve el servicio de la sesión que la pidió; la CLI solo traduce el
    // comando.
    const managed = await ctx.sessionStore.open(sessionId)
    const approval = managed?.service("approval")
    const pending = approval?.pending().find((request) => request.id === id)
    if (scope === "workspace" && approval?.scopes().includes("workspace") !== true) {
      return surface.line("This session has no persistent rule store; use once")
    }
    if (scope === "workspace" && pending?.inputDigest === undefined) {
      return surface.line("The request has no input digest to bind a workspace rule; use once")
    }
    const resolved = approval?.resolve(id, {
      outcome: verdict === "allow" ? "allowed" : "denied",
      ...(scope === undefined ? {} : { scope }),
      ...(reason ? { reason } : {}),
    }) ?? false
    surface.line(
      resolved
        ? `Approval ${id}: ${verdict === "allow" ? "allowed" : "denied"}${
          scope === "workspace" ? " (workspace rule)" : ""
        }`
        : `Approval ${id} is no longer pending`,
    )
  },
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
const CORE_COMMANDS: readonly CliCommand[] = [
  NEW,
  SESSIONS,
  USE,
  HISTORY,
  ENTRIES,
  FORK,
  CLONE,
  CANCEL,
  TOOLS,
  CONTAINMENT,
  USAGE,
  COMPACT,
  PROMPT,
  DELETE,
  APPROVE,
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
