/** Mantenimiento de proveedores. El handle se recibe fuera del árbol y nunca se publica. */
import {
  HarnessError,
  PROVIDER_TEMPLATES,
  type ProviderAdmin,
  type ProviderAdminRoute,
  type ProviderAdminTemplateInfo,
  type ProviderAdminView,
  type ProviderRouteConfig,
  type ProviderRoutePatch,
} from "@rorqual/harness"
import type { LauncherPorts } from "../contracts.ts"
import { missingPortError } from "../errors.ts"

/** Puertos necesarios para el diálogo; no se necesita sesión ni runManager. */
export type ProviderConfigPorts = Pick<
  LauncherPorts,
  "home" | "stdin" | "terminal" | "readSecret" | "output" | "diagnostics" | "write"
>

/** Solo las operaciones que usa este modo; no requiere autoDetect ni complete. */
export type ProviderConfigAdmin = Pick<
  ProviderAdmin,
  "list" | "detect" | "create" | "update" | "remove" | "connect" | "setDefault" | "login" | "logout"
>

class EndOfInput extends Error {}

type CredentialChoice =
  | { readonly kind: "import"; readonly env: string }
  | { readonly kind: "secret" }
  | { readonly kind: "env"; readonly names: readonly string[] }
  | { readonly kind: "none" }

/**
 * Las operaciones se aplican inmediatamente. Salir o EOF no marca onboarding como completado,
 * pero tampoco revierte operaciones ya confirmadas. No se leen secretos desde el canal de líneas.
 *
 * La interfaz es un menú numerado: el estado se muestra antes de elegir y cada operación es un
 * asistente corto con valores por defecto entre corchetes. `0` vuelve al menú o sale, y una opción
 * inválida se vuelve a preguntar en vez de terminar el modo.
 */
export async function runProviderConfig(
  admin: ProviderConfigAdmin,
  ports: ProviderConfigPorts,
): Promise<void> {
  if (!ports.home?.trim()) throw missingPortError("home", "config")
  if (!ports.terminal?.interactive && !ports.stdin) throw missingPortError("stdin", "config")

  const controller = new AbortController()
  // La terminal interactiva lee una línea por vez y libera stdin antes de readSecret. En una
  // tubería se conserva un solo iterador para no perder líneas ya recibidas por el host.
  const input = !ports.terminal?.interactive
    ? ports.stdin!(controller.signal)[Symbol.asyncIterator]()
    : undefined
  const canReadSecret = input === undefined && ports.readSecret !== undefined
  const out = ports.output
  const diagnostic = ports.diagnostics ?? out

  async function ask(prompt: string): Promise<string> {
    let answer: string | undefined
    if (input) {
      ports.write?.(prompt)
      const next = await input.next()
      answer = next.done ? undefined : next.value
    } else {
      answer = await ports.terminal!.ask(prompt, controller.signal)
    }
    if (answer === undefined) throw new EndOfInput()
    return answer.trim()
  }

  async function yes(prompt: string, fallback = false): Promise<boolean> {
    while (true) {
      const answer = await ask(`${prompt} ${fallback ? "[S/n]" : "[s/N]"}: `)
      if (answer === "") return fallback
      if (/^(s|si|sí|y|yes)$/i.test(answer)) return true
      if (/^(n|no)$/i.test(answer)) return false
      out("Responde s o n.")
    }
  }

  async function askNumber(prompt: string, max: number, fallback?: number): Promise<number> {
    while (true) {
      const hint = fallback === undefined ? "" : ` [${fallback}]`
      const answer = await ask(`${prompt}${hint}: `)
      if (answer === "") {
        if (fallback !== undefined) return fallback
        out("Elige una opción.")
        continue
      }
      const value = Number(answer)
      if (Number.isInteger(value) && value >= 0 && value <= max) return value
      out(`Opción no válida. Elige un número entre 0 y ${max}.`)
    }
  }

  async function askText(
    prompt: string,
    options: {
      readonly defaultValue?: string
      readonly required?: boolean
      readonly validate?: (value: string) => string | undefined
    } = {},
  ): Promise<string> {
    while (true) {
      const hint = options.defaultValue ? ` [${options.defaultValue}]` : ""
      const answer = await ask(`${prompt}${hint}: `)
      const value = answer === "" ? (options.defaultValue ?? "") : answer
      if (value === "") {
        if (options.required) {
          out("Este dato es obligatorio.")
          continue
        }
        return ""
      }
      const problem = options.validate?.(value)
      if (problem !== undefined) {
        out(problem)
        continue
      }
      return value
    }
  }

  /** Menú numerado con `0) Volver`; devuelve el índice elegido o `undefined` para volver. */
  async function choose(prompt: string, labels: readonly string[]): Promise<number | undefined> {
    out(prompt)
    labels.forEach((label, index) => out(`  ${index + 1}) ${label}`))
    out("  0) Volver")
    const choice = await askNumber("Elige una opción", labels.length)
    return choice === 0 ? undefined : choice - 1
  }

  async function askRoute(
    routes: readonly ProviderAdminRoute[],
    prompt: string,
  ): Promise<ProviderAdminRoute | undefined> {
    if (routes.length === 0) {
      out("No hay rutas configuradas.")
      return undefined
    }
    out(prompt)
    routes.forEach((route, index) => {
      out(
        `  ${
          index + 1
        }) ${route.id} · ${route.template} · ${route.readiness.state} · ${route.models.length} modelo${
          route.models.length === 1 ? "" : "s"
        }`,
      )
    })
    out("  0) Volver")
    const choice = await askNumber("Elige una ruta", routes.length)
    return choice === 0 ? undefined : routes[choice - 1]
  }

  function report(route: ProviderAdminRoute): void {
    out(`${route.id}: ${route.readiness.state}`)
    for (const issue of route.readiness.issues) {
      if (issue !== route.readiness.state) out(`  ${issue}`)
    }
    if (route.connect?.error) out(`  Conexión: ${route.connect.error}`)
  }

  function defaultLabel(selection: ProviderAdminView["default"]): string {
    return selection === undefined ? "ninguno" : `${selection.provider} / ${selection.model}`
  }

  function credentialLabel(route: ProviderAdminRoute): string {
    if (!route.credential.required) return "no requerida"
    const status = route.credential.configured ? "configurada" : "ausente"
    const source = route.credential.store !== undefined
      ? `almacén ${route.credential.store}`
      : route.credential.env !== undefined
      ? `entorno ${route.credential.env.join(", ")}`
      : route.credential.source
    return source === undefined ? status : `${status} (${source})`
  }

  function templateLabel(template: ProviderAdminTemplateInfo): string {
    const env = template.credentialEnv !== undefined && template.credentialEnv.length > 0
      ? ` · ${template.credentialEnv.join(" o ")}`
      : ""
    return `${template.id} (${template.dialect})${env}`
  }

  /** Un fallo del administrador o de un puerto se informa sin copiar cuerpos ni secretos. */
  function explain(error: unknown): string {
    return error instanceof HarnessError
      ? error.message
      : "No se pudo completar la operación. Revisa la configuración y vuelve a intentar."
  }

  function endpointProblem(value: string): string | undefined {
    let url: URL
    try {
      url = new URL(value)
    } catch {
      return "El endpoint debe ser una URL absoluta HTTP(S)."
    }
    if (
      (url.protocol !== "http:" && url.protocol !== "https:") || url.username !== "" ||
      url.password !== "" || url.search !== "" || url.hash !== ""
    ) {
      return "El endpoint no puede llevar credenciales, consulta ni fragmento."
    }
    return undefined
  }

  function envProblem(value: string): string | undefined {
    const names = envNames(value)
    if (names.length === 0) return "Indica al menos una variable de entorno."
    for (const name of names) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
        return `"${name}" no es un nombre de variable válido.`
      }
    }
    return undefined
  }

  function envNames(value: string): readonly string[] {
    return value.split(",").map((name) => name.trim()).filter((name) => name.length > 0)
  }

  function suggestId(base: string, routes: readonly ProviderAdminRoute[]): string {
    if (!routes.some((route) => route.id === base)) return base
    for (let suffix = 2;; suffix += 1) {
      const id = `${base}-${suffix}`
      if (!routes.some((route) => route.id === id)) return id
    }
  }

  async function showStatus(): Promise<void> {
    const view = await admin.list()
    out("")
    out("Estado de proveedores")
    if (!view.routes.length) out("  Sin rutas configuradas.")
    for (const route of view.routes) {
      out(`  ${route.id} · ${route.template} · ${route.dialect}`)
      out(`    Origen: ${route.baseUrl ?? "sin endpoint"}`)
      out(`    Credencial: ${credentialLabel(route)}`)
      out(`    Estado: ${route.readiness.state}`)
      for (const issue of route.readiness.issues) {
        if (issue !== route.readiness.state) out(`      ${issue}`)
      }
      if (route.connect?.error) out(`    Conexión: ${route.connect.error}`)
      for (const model of route.models) {
        const window = model.contextWindow === undefined
          ? ""
          : ` · ${model.contextWindow.toLocaleString()} tokens`
        out(`    Modelo: ${model.ref.model}${window}`)
      }
    }
    out(`  Predeterminado: ${defaultLabel(view.default)}`)
    if (view.templates.length > 0) {
      out(`  Plantillas: ${view.templates.map((template) => template.id).join(", ")}`)
    }
    const candidates = await admin.detect()
    if (candidates.length > 0) {
      out("  Detectado en el entorno:")
      for (const candidate of candidates) {
        out(
          `    ${candidate.template} (${candidate.credentialEnv})${
            candidate.configured ? " · ya configurado" : ""
          }`,
        )
      }
    }
  }

  async function showHeader(): Promise<void> {
    const view = await admin.list()
    out("")
    out("Proveedores")
    if (!view.routes.length) {
      out("  Sin rutas configuradas. Empieza con 2) Agregar proveedor.")
    } else {
      for (const route of view.routes) {
        out(
          `  ${route.id.padEnd(16)} ${
            route.template.padEnd(18)
          } ${route.readiness.state} · ${route.models.length} modelo${
            route.models.length === 1 ? "" : "s"
          }`,
        )
      }
    }
    out(`  Predeterminado: ${defaultLabel(view.default)}`)
  }

  /** Detección inicial: propone crear e importar lo que ya está en el entorno, con confirmación. */
  async function offerDetected(): Promise<void> {
    const candidates = await admin.detect()
    if (candidates.length === 0) return
    out("")
    out("Credenciales detectadas en el entorno")
    for (const candidate of candidates) {
      const where = candidate.baseUrl === undefined ? "" : ` · ${candidate.baseUrl}`
      if (candidate.configured) {
        out(`  ${candidate.template} (${candidate.credentialEnv})${where} · ya configurado`)
        continue
      }
      out(`  ${candidate.template} (${candidate.credentialEnv})${where}`)
      if (!await yes(`¿Crear e importar ${candidate.template}?`, true)) continue
      try {
        report(
          await admin.create(
            { id: candidate.template, template: candidate.template },
            { importEnv: candidate.credentialEnv, connect: true },
          ),
        )
      } catch (error) {
        diagnostic(`No se pudo crear ${candidate.template}: ${explain(error)}`)
      }
    }
  }

  async function add(): Promise<void> {
    const view = await admin.list()
    out("")
    out("Agregar proveedor")
    const index = await choose(
      "¿Qué proveedor quieres agregar?",
      view.templates.map(templateLabel),
    )
    if (index === undefined) return
    const template = view.templates[index]
    if (template === undefined) return
    const templateId = PROVIDER_TEMPLATES.find((candidate) => candidate === template.id)
    if (templateId === undefined) {
      out("El administrador declaró una plantilla desconocida.")
      return
    }
    const id = await askText("Identificador", {
      defaultValue: suggestId(template.id, view.routes),
      required: true,
      validate: (value) => {
        if (!/^[a-z][a-z0-9-]*$/.test(value)) {
          return "El identificador debe empezar con una letra y usar minúsculas, números o guiones."
        }
        if (view.routes.some((route) => route.id === value)) {
          return "Ya existe una ruta con ese identificador."
        }
        return undefined
      },
    })
    const baseUrl = template.baseUrl === undefined
      ? await askText("Endpoint (URL absoluta HTTP(S))", {
        required: true,
        validate: endpointProblem,
      })
      : await askText(
        "Endpoint (vacío usa el de la plantilla)",
        { validate: endpointProblem },
      )

    const detected = (await admin.detect()).find((candidate) =>
      candidate.template === template.id && !candidate.configured
    )
    const credentialChoices: CredentialChoice[] = []
    const labels: string[] = []
    if (detected !== undefined) {
      credentialChoices.push({ kind: "import", env: detected.credentialEnv })
      labels.push(`Importar ${detected.credentialEnv} del entorno`)
    }
    if (canReadSecret) {
      credentialChoices.push({ kind: "secret" })
      labels.push("Escribir la credencial ahora (sin eco)")
    }
    credentialChoices.push({ kind: "env", names: [] })
    labels.push("Referencia a una variable de entorno")
    credentialChoices.push({ kind: "none" })
    labels.push("Sin credencial")
    const credentialIndex = await choose("¿Cómo se resuelve la credencial?", labels)
    if (credentialIndex === undefined) return
    let credentialChoice = credentialChoices[credentialIndex]
    if (credentialChoice === undefined) return
    if (credentialChoice.kind === "env") {
      const value = await askText(
        "Variables de entorno separadas por comas",
        {
          defaultValue: detected?.credentialEnv ?? template.credentialEnv?.[0] ?? "",
          required: true,
          validate: envProblem,
        },
      )
      credentialChoice = { kind: "env", names: envNames(value) }
    }

    const endpointSummary = baseUrl === "" ? "el de la plantilla" : baseUrl
    const credentialSummary = credentialChoice.kind === "import"
      ? `importar ${credentialChoice.env} del entorno`
      : credentialChoice.kind === "secret"
      ? `almacén ${id}`
      : credentialChoice.kind === "env"
      ? `entorno ${credentialChoice.names.join(", ")}`
      : "sin credencial"
    out("Resumen")
    out(`  Ruta: ${id}`)
    out(`  Plantilla: ${templateId} (${template.dialect})`)
    out(`  Endpoint: ${endpointSummary}`)
    out(`  Credencial: ${credentialSummary}`)
    if (!await yes("¿Crear la ruta y conectarla ahora?", true)) {
      out("Alta cancelada.")
      return
    }

    let secret: string | undefined
    if (credentialChoice.kind === "secret") {
      if (!ports.readSecret) {
        out("Esta terminal no puede leer la credencial sin eco.")
        return
      }
      secret = await ports.readSecret("Credencial (sin eco): ")
      if (secret === undefined || secret.trim().length === 0) {
        out("Alta cancelada: no se leyó la credencial.")
        return
      }
    }

    const credential = credentialChoice.kind === "secret"
      ? { store: id }
      : credentialChoice.kind === "env"
      ? { env: credentialChoice.names }
      : undefined
    const route: ProviderRouteConfig = {
      id,
      template: templateId,
      ...(baseUrl === "" ? {} : { baseUrl }),
      ...(credential === undefined ? {} : { credential }),
    }
    try {
      await admin.create(
        route,
        credentialChoice.kind === "import"
          ? { importEnv: credentialChoice.env, connect: false }
          : { connect: false },
      )
    } catch (error) {
      diagnostic(`No se pudo crear la ruta: ${explain(error)}`)
      return
    }
    if (credentialChoice.kind === "secret" && secret !== undefined) {
      try {
        await admin.login(id, secret)
      } catch (error) {
        diagnostic(`La ruta se creó, pero no se pudo guardar la credencial: ${explain(error)}`)
      }
    }
    try {
      report(await admin.connect(id))
    } catch (error) {
      diagnostic(`No se pudo conectar la ruta: ${explain(error)}`)
    }
  }

  async function edit(): Promise<void> {
    const view = await admin.list()
    const route = await askRoute(view.routes, "¿Qué ruta quieres editar?")
    if (route === undefined) return
    const field = await choose("¿Qué quieres cambiar?", [
      "Endpoint",
      "Credencial",
      "Headers",
      "Defaults",
    ])
    if (field === undefined) return
    let patch: ProviderRoutePatch
    if (field === 0) {
      const current = route.baseUrl ?? "sin endpoint"
      const value = await askText(
        `URL completa (origen actual: ${current}; vacío conserva, "-" usa la de la plantilla)`,
        { validate: endpointProblem },
      )
      if (value === "") return
      patch = { baseUrl: value === "-" ? null : value }
    } else if (field === 1) {
      const action = await choose("Credencial", [
        "Usar un almacén",
        "Usar variables de entorno",
        "Quitar la credencial",
      ])
      if (action === undefined) return
      if (action === 0) {
        const store = await askText("Nombre en el almacén", {
          defaultValue: route.credential.store ?? route.id,
          required: true,
        })
        patch = { credential: { store } }
      } else if (action === 1) {
        const value = await askText("Variables separadas por comas", {
          defaultValue: route.credential.env?.join(", ") ?? "",
          required: true,
          validate: envProblem,
        })
        patch = { credential: { env: envNames(value) } }
      } else {
        patch = { credential: null }
      }
    } else {
      const name = field === 2 ? "headers" : "defaults"
      const value = await askText(`${name} en JSON (vacío conserva, "-" quita)`)
      if (value === "") return
      let parsed: unknown = null
      if (value !== "-") {
        try {
          parsed = JSON.parse(value)
        } catch {
          out("JSON inválido.")
          return
        }
        if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
          out("Debe ser un objeto JSON.")
          return
        }
      }
      patch = { [name]: value === "-" ? null : parsed } as ProviderRoutePatch
    }
    try {
      report(await admin.update(route.id, patch, { connect: true }))
    } catch (error) {
      diagnostic(`No se pudo editar la ruta: ${explain(error)}`)
    }
  }

  async function chooseDefault(): Promise<void> {
    const view = await admin.list()
    const models = view.routes
      .filter((route) => route.readiness.state === "ready")
      .flatMap((route) => route.models)
    out("")
    out(`Predeterminado actual: ${defaultLabel(view.default)}`)
    if (models.length === 0) {
      out("No hay modelos descubiertos y listos. Conecta una ruta primero.")
      if (view.default !== undefined && await yes("¿Quitar el predeterminado actual?", false)) {
        await admin.setDefault(undefined)
        out("Predeterminado eliminado.")
      }
      return
    }
    models.forEach((model, index) => {
      const window = model.contextWindow === undefined
        ? ""
        : ` · ${model.contextWindow.toLocaleString()} tokens`
      out(`  ${index + 1}) ${model.ref.provider} / ${model.ref.model}${window}`)
    })
    out(`  ${models.length + 1}) Quitar el predeterminado`)
    out("  0) Volver")
    const choice = await askNumber(
      "Elige un modelo",
      models.length + 1,
      models.length === 1 ? 1 : undefined,
    )
    if (choice === 0) return
    if (choice === models.length + 1) {
      await admin.setDefault(undefined)
      out("Predeterminado eliminado.")
      return
    }
    const model = models[choice - 1]
    if (model === undefined) return
    await admin.setDefault(model.ref)
    out(`Predeterminado: ${model.ref.provider} / ${model.ref.model}`)
  }

  async function credentials(): Promise<void> {
    const view = await admin.list()
    out("")
    const manageable = view.routes.filter((route) => route.credential.writable)
    if (manageable.length === 0) {
      out("Ninguna ruta usa un almacén de credenciales editable.")
      out("Usa 3) Editar una ruta para darle una referencia de almacén.")
      return
    }
    const route = await askRoute(manageable, "¿Qué ruta?")
    if (route === undefined) return
    out(`  ${route.id}: ${credentialLabel(route)}`)
    const action = await choose("Credencial", [
      "Guardar una credencial (sin eco)",
      "Borrar la credencial del almacén",
    ])
    if (action === undefined) return
    if (action === 0) {
      if (!canReadSecret) {
        out("Guardar la credencial requiere una terminal interactiva.")
        return
      }
      const secret = await ports.readSecret!("Credencial (sin eco): ")
      if (secret === undefined || secret.trim().length === 0) {
        out("Operación cancelada.")
        return
      }
      try {
        report(await admin.login(route.id, secret))
        out("Credencial guardada. Puedes probar la conexión con 4).")
      } catch (error) {
        diagnostic(`No se pudo guardar la credencial: ${explain(error)}`)
      }
      return
    }
    if (!await yes(`¿Borrar la credencial de ${route.id}?`, false)) return
    try {
      report(await admin.logout(route.id))
      out("Credencial eliminada.")
    } catch (error) {
      diagnostic(`No se pudo borrar la credencial: ${explain(error)}`)
    }
  }

  async function remove(): Promise<void> {
    const view = await admin.list()
    const route = await askRoute(view.routes, "¿Qué ruta quieres eliminar?")
    if (route === undefined) return
    const isDefault = view.default?.provider === route.id
    if (isDefault) out("Es el modelo predeterminado; se limpiará al eliminar la ruta.")
    if (!await yes(`¿Eliminar la ruta ${route.id}?`, false)) return
    try {
      await admin.remove(route.id)
      out(`Ruta ${route.id} eliminada.${isDefault ? " Predeterminado eliminado." : ""}`)
    } catch (error) {
      diagnostic(`No se pudo eliminar la ruta: ${explain(error)}`)
    }
  }

  async function testConnection(): Promise<void> {
    const view = await admin.list()
    const route = await askRoute(view.routes, "¿Qué ruta quieres probar?")
    if (route === undefined) return
    try {
      report(await admin.connect(route.id))
    } catch (error) {
      diagnostic(`No se pudo conectar: ${explain(error)}`)
    }
  }

  async function mainMenu(): Promise<number> {
    out("")
    out("¿Qué quieres hacer?")
    out("  1) Ver estado")
    out("  2) Agregar proveedor")
    out("  3) Editar una ruta")
    out("  4) Probar conexión")
    out("  5) Elegir modelo predeterminado")
    out("  6) Gestionar credenciales")
    out("  7) Eliminar una ruta")
    out("  0) Salir")
    return await askNumber("Elige una opción", 7)
  }

  const actions: readonly (() => Promise<void>)[] = [
    showStatus,
    add,
    edit,
    testConnection,
    chooseDefault,
    credentials,
    remove,
  ]

  try {
    await showHeader()
    await offerDetected()
    while (true) {
      const choice = await mainMenu()
      if (choice === 0) return
      const action = actions[choice - 1]
      if (action === undefined) continue
      try {
        await action()
      } catch (error) {
        if (error instanceof EndOfInput) throw error
        diagnostic(explain(error))
      }
      await showHeader()
    }
  } catch (error) {
    if (!(error instanceof EndOfInput)) throw error
  } finally {
    controller.abort()
    await input?.return?.()
  }
}
