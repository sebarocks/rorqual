/**
 * Plugins de superficie de sesión (modo-serve.md, §5.1; D179).
 *
 * `sessions.api`, `approvals.api` y `rules.api`: las rutas del contrato de sesión, de
 * aprobación y de reglas persistentes. Cada una inyecta `http` y registra sus rutas en su
 * `apply`, con la desinstalación como efecto. El contrato HTTP —paths y JSON— no cambia:
 * las rutas se conservan de la implementación anterior, con `access: "principal"` y el
 * handler nuevo `(request, ctx)`.
 *
 * La admisión (identidad y acceso) llega en la fase siguiente: hasta entonces el principal
 * viaja por `HttpCarrier.read`, que es como los tests ejercitan estas rutas sin socket.
 */
import type { Component } from "./contracts.ts"
import {
  type ApprovalDecision,
  type ApprovalRequest,
  type ApprovalRuleStore,
  type ExecutionMode,
  type HttpSurfaceRoute,
  type HttpWire,
  isJsonSerializable,
  type ModelRef,
  type ModelService,
  type SessionCreateOptions,
  UNSERIALIZABLE,
} from "./contracts.ts"
import { HarnessError } from "./errors.ts"
import { containmentReport, readExecutionMode } from "./capabilities/containment.ts"

export interface SessionRoutesOptions {
  /** Tamaño máximo del cuerpo de una petición. Por defecto, 64 KiB. */
  readonly maxBodyBytes?: number
  /** Plazo máximo para leer el cuerpo de una petición. Por defecto, 30 s. */
  readonly bodyTimeoutMs?: number
  /** Comprobación de despliegue antes de crear una sesión; no se publica como servicio. */
  readonly beforeCreate?: (options: SessionCreateOptions) => Promise<ModelRef | void>
}

interface ResolvedBodyOptions {
  readonly maxBodyBytes: number
  readonly bodyTimeoutMs: number
}

function resolveBodyOptions(options: SessionRoutesOptions): ResolvedBodyOptions {
  const maxBodyBytes = options.maxBodyBytes ?? 64 * 1024
  if (!Number.isInteger(maxBodyBytes) || maxBodyBytes < 1) {
    throw new RangeError("maxBodyBytes must be a positive integer")
  }
  const bodyTimeoutMs = options.bodyTimeoutMs ?? 30_000
  if (!Number.isInteger(bodyTimeoutMs) || bodyTimeoutMs < 1) {
    throw new RangeError("bodyTimeoutMs must be a positive integer")
  }
  return { maxBodyBytes, bodyTimeoutMs }
}

type ApplyContext = Parameters<NonNullable<Component["apply"]>>[0]

/**
 * Plugin `sessions.api`: las rutas del contrato de sesión.
 *
 * Lee la vista de sesión del store, no el bus ni el árbol: por eso inyecta `sessionStore`,
 * `sessionRuns` y `runManager`, y no `events` ni `llm`.
 */
export function sessionRoutesComponent(options: SessionRoutesOptions = {}): Component {
  const body = resolveBodyOptions(options)
  return {
    inject: ["http", "http.wire", "sessionStore", "sessionRuns", "runManager"],
    // `models` es del kernel y puede faltar en una composición mínima: el catálogo de modelos se
    // publica solo si está, y el alta sigue aceptando un cuerpo sin modelo.
    optional: ["models"],
    provide: [],
    apply: async function* (ctx) {
      const wire = ctx.get("http.wire") as HttpWire
      const models = ctx.get("models", false) as ModelService | undefined
      const routes: readonly HttpSurfaceRoute[] = [
        {
          method: "GET",
          path: "/execution-modes",
          access: "principal",
          handler: () => {
            // El selector del cliente necesita saber qué modos aplica **este** despliegue antes de
            // ofrecerlos: pedir uno imposible falla cerrado en el alta, pero un selector que
            // ofrece una opción que responde 501 es una trampa. `executionModes` es opcional para
            // no romper un store que no lo implemente: en ese caso solo se declara `full`.
            const report = ctx.sessionStore.executionModes?.() ?? {
              defaultMode: "full" as const,
              ceiling: "full" as const,
              modes: [{
                mode: "full" as const,
                available: true,
                enforcement: "none" as const,
                backend: "none",
              }],
            }
            return wire.json(200, {
              default: report.defaultMode,
              ceiling: report.ceiling,
              modes: report.modes.map((entry) =>
                entry.available
                  ? {
                    mode: entry.mode,
                    available: true,
                    ...(entry.enforcement === undefined ? {} : { enforcement: entry.enforcement }),
                    ...(entry.backend === undefined ? {} : { backend: entry.backend }),
                  }
                  : { mode: entry.mode, available: false }
              ),
            })
          },
        },
        {
          method: "GET",
          path: "/models",
          access: "principal",
          handler: () => {
            if (models === undefined) return wire.json(200, { providers: [] })
            const defaultRef = models.default
            return wire.json(200, {
              ...(defaultRef === undefined ? {} : { default: defaultRef }),
              providers: models.providers().map((provider) => ({
                route: provider.route,
                dialect: provider.dialect,
                source: provider.source,
                models: provider.models.map((info) => ({
                  provider: info.ref.provider,
                  model: info.ref.model,
                  ...(info.contextWindow === undefined
                    ? {}
                    : { contextWindow: info.contextWindow }),
                })),
              })),
            })
          },
        },
        {
          method: "POST",
          path: "/sessions",
          access: "principal",
          handler: async (request) => {
            // El modo y el modelo son opcionales: un cliente sin cuerpo crea la sesión con los
            // defaults del store. El cuerpo elige lo que es inmutable al crear.
            const selection = readSessionCreate(
              await readJsonBody(request, body.maxBodyBytes, body.bodyTimeoutMs),
              models,
            )
            const activeModel = await options.beforeCreate?.(selection)
            const session = await ctx.sessionStore.create(
              activeModel === undefined || selection.model !== undefined
                ? selection
                : { ...selection, model: activeModel },
            )
            // El reporte viaja proyectado: el servicio del árbol lleva `confine` y firmas, que no
            // son serializables ni forman parte del contrato del transporte.
            const containment = session.service("containment")
            return wire.json(201, {
              id: session.id,
              createdAt: session.createdAt,
              ...(session.workspace === undefined ? {} : { workspace: session.workspace }),
              ...(containment === undefined ? {} : { containment: containmentReport(containment) }),
            })
          },
        },
        {
          method: "GET",
          path: "/sessions",
          access: "principal",
          handler: () =>
            wire.json(200, {
              // La agrupación es una proyección de la cabecera (M6): el almacenamiento sigue plano.
              groups: ctx.sessionStore.groups(),
              quarantined: ctx.sessionStore.quarantined(),
            }),
        },
        {
          method: "GET",
          path: "/sessions/:id",
          access: "principal",
          handler: (_request, { params }) => {
            // Una sola lectura sirve la vista (M6): historial, estado, aprobaciones
            // pendientes y la marca del stream. No monta el árbol.
            const view = ctx.sessionStore.view(params.id)
            if (!view) throw new HarnessError("not_found", `Unknown session: ${params.id}`)
            return wire.json(200, {
              ...view,
              approvals: view.approvals.map(wireApproval),
            })
          },
        },
        {
          method: "GET",
          path: "/sessions/:id/entries",
          access: "principal",
          handler: (_request, { params }) => {
            const entries = ctx.sessionStore.entries(params.id)
            if (entries === undefined) {
              throw new HarnessError("not_found", `Unknown session: ${params.id}`)
            }
            return wire.json(200, {
              entries,
              leafId: entries.at(-1)?.id ?? null,
            })
          },
        },
        {
          method: "POST",
          path: "/sessions/:id/fork",
          access: "principal",
          handler: async (request, { params }) => {
            const bodyJson = await readJsonBody(request, body.maxBodyBytes, body.bodyTimeoutMs)
            let entryId: string | undefined
            if (bodyJson !== undefined) {
              if (!isRecord(bodyJson)) {
                throw new HarnessError(
                  "invalid_input",
                  "Body must be JSON of the form { entryId?: string }",
                )
              }
              if (bodyJson.entryId !== undefined && typeof bodyJson.entryId !== "string") {
                throw new HarnessError("invalid_input", "entryId must be a string")
              }
              entryId = bodyJson.entryId
            }
            const forked = await ctx.sessionStore.fork(params.id, entryId)
            return wire.json(201, { id: forked.id, createdAt: forked.createdAt })
          },
        },
        {
          method: "POST",
          path: "/sessions/:id/clone",
          access: "principal",
          handler: async (_request, { params }) => {
            const cloned = await ctx.sessionStore.clone(params.id)
            return wire.json(201, { id: cloned.id, createdAt: cloned.createdAt })
          },
        },
        {
          method: "DELETE",
          path: "/sessions/:id",
          access: "principal",
          handler: async (_request, { params }) => {
            if (!await ctx.sessionStore.remove(params.id)) {
              throw new HarnessError("not_found", `Unknown session: ${params.id}`)
            }
            return new Response(null, { status: 204 })
          },
        },
        {
          method: "POST",
          path: "/sessions/:id/messages",
          access: "principal",
          handler: async (request, { params }) => {
            const bodyJson = await readJsonBody(request, body.maxBodyBytes, body.bodyTimeoutMs)
            if (
              !isRecord(bodyJson) || typeof bodyJson.message !== "string" ||
              !bodyJson.message.trim()
            ) {
              throw new HarnessError(
                "invalid_input",
                "Body must be JSON of the form { message: string }",
              )
            }
            const selected = ctx.sessionStore.view(params.id)
            if (selected !== undefined) await options.beforeCreate?.({ model: selected.model })
            const run = await ctx.runManager.start(params.id, bodyJson.message)
            return wire.json(202, { runId: run.id })
          },
        },
        {
          method: "POST",
          path: "/sessions/:id/compact",
          access: "principal",
          handler: async (request, { params }) => {
            const bodyJson = await readJsonBody(request, body.maxBodyBytes, body.bodyTimeoutMs)
            let instructions: string | undefined
            if (bodyJson !== undefined && bodyJson !== null) {
              if (!isRecord(bodyJson)) {
                throw new HarnessError(
                  "invalid_input",
                  "Body must be JSON of the form { instructions?: string }",
                )
              }
              if (
                bodyJson.instructions !== undefined && typeof bodyJson.instructions !== "string"
              ) {
                throw new HarnessError("invalid_input", "instructions must be a string")
              }
              instructions = bodyJson.instructions as string | undefined
            }
            const selected = ctx.sessionStore.view(params.id)
            if (selected !== undefined) await options.beforeCreate?.({ model: selected.model })
            const status = ctx.sessionRuns.status(params.id)
            if (status === "missing") {
              throw new HarnessError("not_found", `Unknown session: ${params.id}`)
            }
            if (status === "running") {
              throw new HarnessError("conflict", `Session is running: ${params.id}`)
            }
            const managed = await ctx.sessionStore.open(params.id)
            if (!managed) throw new HarnessError("not_found", `Unknown session: ${params.id}`)
            const compaction = managed.service("compaction")
            if (compaction === undefined) {
              throw new HarnessError(
                "not_implemented",
                "This session's composition has no compaction service",
              )
            }
            const outcome = await compaction.compact(
              instructions === undefined ? {} : { instructions },
            )
            return wire.json(200, outcome)
          },
        },
        {
          method: "POST",
          path: "/sessions/:id/reload",
          access: "principal",
          handler: async (_request, { params }) => {
            const managed = await ctx.sessionStore.reload(params.id)
            return wire.json(200, {
              id: managed.id,
              ...(managed.profile === undefined ? {} : { profile: managed.profile }),
            })
          },
        },
        {
          method: "POST",
          path: "/sessions/:id/cancel",
          access: "principal",
          handler: (_request, { params }) => {
            if (ctx.sessionRuns.status(params.id) === "missing") {
              throw new HarnessError("not_found", `Unknown session: ${params.id}`)
            }
            return wire.json(200, { cancelled: ctx.runManager.cancel(params.id) })
          },
        },
      ]
      for (const route of routes) {
        yield ctx.http.register(route)
      }
    },
  }
}

/**
 * Plugin `approvals.api`: respuesta de un approval (D92).
 *
 * La capacidad vive en la composición de la sesión: la ruta abre la sesión y llama a su
 * `resolve`. Cada solicitud es de un solo uso, así que un id desconocido o ya resuelto
 * responde `404`.
 */
export function approvalRoutesComponent(options: SessionRoutesOptions = {}): Component {
  const body = resolveBodyOptions(options)
  return {
    inject: ["http", "http.wire", "sessionStore"],
    provide: [],
    apply: async function* (ctx) {
      const wire = ctx.get("http.wire") as HttpWire
      yield ctx.http.register({
        method: "POST",
        path: "/sessions/:id/approvals/:approvalId",
        access: "principal",
        handler: async (request, { params }) => {
          const decision = readApprovalDecision(
            await readJsonBody(request, body.maxBodyBytes, body.bodyTimeoutMs),
          )
          const managed = await ctx.sessionStore.open(params.id)
          if (!managed) throw new HarnessError("not_found", `Unknown session: ${params.id}`)
          const approval = managed.service("approval")
          if (approval === undefined) {
            throw new HarnessError("not_found", `Unknown approval: ${params.approvalId}`)
          }
          if (decision.scope === "workspace") {
            if (!approval.scopes().includes("workspace")) {
              throw new HarnessError(
                "invalid_input",
                "This session has no persistent approval-rule store; use scope 'once'",
              )
            }
            const pending = approval.pending().find((entry) => entry.id === params.approvalId)
            if (pending !== undefined && pending.inputDigest === undefined) {
              throw new HarnessError(
                "invalid_input",
                "The approval has no input digest to bind a workspace rule",
              )
            }
          }
          if (!approval.resolve(params.approvalId, decision)) {
            throw new HarnessError("not_found", `Unknown approval: ${params.approvalId}`)
          }
          return wire.json(200, {
            resolved: true,
            approvalId: params.approvalId,
            outcome: decision.outcome,
          })
        },
      })
    },
  }
}

/**
 * Plugin `rules.api`: rutas de las reglas persistentes de aprobación (M4b).
 *
 * Sin almacén no se registran: un despliegue sin reglas responde `404` en vez de fingir
 * una lista vacía.
 */
export function approvalRulesRoutesComponent(): Component {
  return {
    inject: ["http", "http.wire"],
    optional: ["approvalRules"],
    provide: [],
    apply: async function* (ctx) {
      const rules = ctx.get("approvalRules", false) as ApprovalRuleStore | undefined
      if (rules === undefined) return
      const wire = ctx.get("http.wire") as HttpWire
      yield ctx.http.register({
        method: "GET",
        path: "/approval-rules",
        access: "principal",
        handler: async () => wire.json(200, { rules: await rules.list() }),
      })
      yield ctx.http.register({
        method: "DELETE",
        path: "/approval-rules/:ruleId",
        access: "principal",
        handler: async (_request, { params }) => {
          if (!await rules.revoke(params.ruleId)) {
            throw new HarnessError("not_found", `Unknown approval rule: ${params.ruleId}`)
          }
          return wire.json(200, { revoked: true, ruleId: params.ruleId })
        },
      })
    },
  }
}

/** Valida el cuerpo de una respuesta de approval; el servicio no confía en la forma. */
function readApprovalDecision(body: unknown): ApprovalDecision {
  if (!isRecord(body)) {
    throw new HarnessError("invalid_input", "Body must be JSON of the form { outcome }")
  }
  const outcome = body.outcome
  if (outcome !== "allowed" && outcome !== "denied" && outcome !== "cancelled") {
    throw new HarnessError("invalid_input", "outcome must be 'allowed', 'denied' or 'cancelled'")
  }
  if (body.reason !== undefined && typeof body.reason !== "string") {
    throw new HarnessError("invalid_input", "reason must be a string")
  }
  if (body.scope !== undefined && body.scope !== "once" && body.scope !== "workspace") {
    throw new HarnessError("invalid_input", "scope must be 'once' or 'workspace'")
  }
  return {
    outcome,
    ...(body.reason === undefined ? {} : { reason: body.reason }),
    ...(body.scope === undefined ? {} : { scope: body.scope as "once" | "workspace" }),
  }
}

/**
 * Valida el cuerpo del alta de sesión (M3).
 *
 * `mode` y `model` son inmutables para la sesión: se eligen aquí y la cabecera los conserva. El
 * resto del cuerpo se ignora a propósito; un cliente no decide la composición ni el workspace.
 */
function readSessionCreate(body: unknown, models?: ModelService): SessionCreateOptions {
  if (body === undefined || body === null) return {}
  if (!isRecord(body)) {
    throw new HarnessError("invalid_input", "Body must be JSON of the form { mode, model }")
  }
  const mode = body.mode === undefined ? undefined : readSessionMode(body.mode)
  const model = body.model === undefined ? undefined : readSessionModel(body.model, models)
  return {
    ...(mode === undefined ? {} : { mode }),
    ...(model === undefined ? {} : { model }),
  }
}

function readSessionMode(value: unknown): ExecutionMode {
  try {
    return readExecutionMode(value)
  } catch {
    throw new HarnessError(
      "invalid_input",
      "mode must be 'read-only', 'workspace-write' or 'full'",
    )
  }
}

/**
 * Ref de modelo del alta, validada contra el catálogo vigente.
 *
 * La forma se valida siempre; la pertenencia, solo cuando hay servicio y la ruta declara catálogo.
 * Una ruta sin catálogo acepta el string exacto —el plugin puede resolver modelos opacos— y la
 * sesión falla cerrada al montar si no lo conoce. Sin servicio, la ref viaja y el store decide.
 */
function readSessionModel(value: unknown, models?: ModelService): ModelRef {
  if (!isRecord(value)) {
    throw new HarnessError(
      "invalid_input",
      "model must be an object of the form { provider, model }",
    )
  }
  const provider = value.provider
  const model = value.model
  if (typeof provider !== "string" || provider.length === 0) {
    throw new HarnessError("invalid_input", "model.provider must be a non-empty string")
  }
  if (typeof model !== "string" || model.length === 0) {
    throw new HarnessError("invalid_input", "model.model must be a non-empty string")
  }
  const ref: ModelRef = { provider, model }
  if (models === undefined) return ref
  const route = models.providers().find((candidate) => candidate.route === provider)
  if (route === undefined) {
    throw new HarnessError("invalid_input", `unknown provider "${provider}"`)
  }
  if (
    route.models.length > 0 &&
    !route.models.some((candidate) => candidate.ref.model === model)
  ) {
    throw new HarnessError(
      "invalid_input",
      `model "${model}" is not in the catalog of provider "${provider}"`,
    )
  }
  return ref
}

/**
 * Deja una solicitud lista para el JSON de la respuesta.
 *
 * Un `details` que no se puede serializar convertiría el `200` en un `500`; la capacidad
 * ya lo sustituye en el origen (6.2) y esto cubre a cualquier otro `ApprovalService`.
 */
function wireApproval(request: ApprovalRequest): ApprovalRequest {
  if (request.details === undefined || isJsonSerializable(request)) return request
  return { ...request, details: UNSERIALIZABLE }
}

async function readJsonBody(
  request: Request,
  maxBytes: number,
  timeoutMs: number,
): Promise<unknown> {
  const declared = request.headers.get("content-length")
  if (declared !== null && Number(declared) > maxBytes) {
    throw new HarnessError("payload_too_large", `Request body exceeds ${maxBytes} bytes`)
  }
  const text = await readTextBody(request, maxBytes, timeoutMs)
  if (!text) return undefined
  try {
    return JSON.parse(text)
  } catch {
    throw new HarnessError("invalid_input", "Request body was not valid JSON")
  }
}

async function readTextBody(
  request: Request,
  maxBytes: number,
  timeoutMs: number,
): Promise<string> {
  const body = request.body
  if (!body) return ""
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let total = 0
  let text = ""
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    try {
      reader.cancel().catch(() => undefined)
    } catch {
      // El lector ya se liberó: la lectura terminó justo antes del plazo.
    }
  }, timeoutMs)
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (timedOut) {
        throw new HarnessError("request_timeout", `Request body timed out after ${timeoutMs} ms`)
      }
      if (done) break
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined)
        throw new HarnessError("payload_too_large", `Request body exceeds ${maxBytes} bytes`)
      }
      text += decoder.decode(value, { stream: true })
    }
    text += decoder.decode()
    return text
  } finally {
    clearTimeout(timer)
    reader.releaseLock()
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}
