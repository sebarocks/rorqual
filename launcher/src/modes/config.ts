/** Mantenimiento de proveedores. El handle se recibe fuera del árbol y nunca se publica. */
import type { ProviderAdmin, ProviderAdminRoute, ProviderRouteConfig } from "@rorqual/harness"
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

/**
 * Las operaciones se aplican inmediatamente. Salir o EOF no marca onboarding como completado,
 * pero tampoco revierte operaciones ya confirmadas. No se leen secretos desde el canal de líneas.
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
  async function yes(prompt: string): Promise<boolean> {
    return /^(s|si|sí|y|yes)$/i.test(await ask(`${prompt} [s/N] `))
  }
  function report(route: ProviderAdminRoute): void {
    out(`${route.id}: ${route.readiness.state}`)
    for (const issue of route.readiness.issues) out(`  ${issue}`)
    if (route.connect?.error) out(`  conexión: ${route.connect.error}`)
  }
  async function status(): Promise<void> {
    const view = await admin.list()
    out("Estado de proveedores:")
    if (!view.routes.length) out("  Sin rutas configuradas.")
    for (const route of view.routes) {
      out(
        `  ${route.id} plantilla=${route.template} dialecto=${route.dialect} origen=${
          route.baseUrl ?? "sin endpoint"
        } catálogo=${route.source}`,
      )
      out(
        `    credencial: ${
          route.credential.required
            ? (route.credential.configured ? "configurada" : "no configurada")
            : "no requerida"
        }${
          route.credential.source ? ` (${route.credential.source})` : ""
        }; estado=${route.readiness.state}`,
      )
      for (const issue of route.readiness.issues) out(`    ${issue}`)
      if (route.connect?.error) out(`    conexión: ${route.connect.error}`)
      for (const model of route.models) out(`    modelo: ${model.ref.provider}/${model.ref.model}`)
    }
    out(`Default: ${view.default ? `${view.default.provider}/${view.default.model}` : "ninguno"}`)
    out(`Plantillas: ${view.templates.map((item) => item.id).join(", ") || "ninguna"}`)
  }
  async function detect(): Promise<void> {
    const candidates = await admin.detect()
    if (!candidates.length) out("No se detectaron credenciales de proveedores.")
    for (const candidate of candidates) {
      out(
        `Detectado: ${candidate.template} (${candidate.credentialEnv})${
          candidate.baseUrl ? ` origen=${candidate.baseUrl}` : ""
        }${candidate.configured ? "; ya configurado" : ""}`,
      )
      if (
        candidate.configured || !await yes(`¿Crear ${candidate.template} e importar la credencial?`)
      ) continue
      // El origen proyectado no conserva la ruta; create recupera la URL íntegra del entorno.
      try {
        const route = await admin.create(
          { id: candidate.template, template: candidate.template },
          { importEnv: candidate.credentialEnv, connect: true },
        )
        report(route)
      } catch {
        diagnostic("No se pudo crear el proveedor detectado. Revisa la configuración y reintenta.")
      }
    }
  }
  async function create(): Promise<void> {
    const id = await ask("Id de ruta: ")
    const template = await ask("Plantilla: ")
    const view = await admin.list()
    if (!view.templates.some((item) => item.id === template)) throw new Error("unknown template")
    const baseUrl = await ask("Base URL (vacío para la plantilla): ")
    const suggestedStore = view.templates.find((item) => item.id === template)?.credentialStore
    const storeInput = await ask(
      `Nombre de almacén de credencial${
        suggestedStore
          ? ` (por defecto ${suggestedStore}; '-' para omitir)`
          : " (vacío si no requiere)"
      }: `,
    )
    const store = storeInput === "-" ? "" : storeInput || suggestedStore || ""
    const route: ProviderRouteConfig = {
      id,
      template: template as ProviderRouteConfig["template"],
      ...(baseUrl ? { baseUrl } : {}),
      ...(store ? { credential: { store } } : {}),
    }
    report(await admin.create(route, { connect: true }))
  }
  async function edit(): Promise<void> {
    const id = await ask("Id de ruta: ")
    const field = await ask("Campo (baseUrl, credential, headers, defaults): ")
    if (!["baseUrl", "credential", "headers", "defaults"].includes(field)) {
      throw new Error("unknown field")
    }
    const value = await ask(
      field === "baseUrl"
        ? "URL completa (- para quitar): "
        : `${field}: JSON (- para quitar; headers no debe contener secretos): `,
    )
    let parsed: unknown = undefined
    if (value !== "-") {
      if (field === "baseUrl") parsed = value
      else {
        parsed = JSON.parse(value)
        if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
          throw new Error("expected object")
        }
      }
    }
    const patch = { [field]: parsed } as Partial<Omit<ProviderRouteConfig, "id">>
    report(await admin.update(id, patch, { connect: true }))
  }
  async function chooseDefault(): Promise<void> {
    const view = await admin.list()
    const models = view.routes.filter((route) => route.readiness.state === "ready").flatMap((
      route,
    ) => route.models.map((model) => model.ref))
    if (!models.length) {
      out("No hay modelos descubiertos y listos. Conecta una ruta primero.")
      if (view.default && await yes("¿Limpiar el default actual?")) {
        await admin.setDefault(undefined)
      }
      return
    }
    models.forEach((model, index) => out(`  ${index + 1}. ${model.provider}/${model.model}`))
    const choice = await ask(
      models.length === 1
        ? "Número de modelo [1], o - para limpiar: "
        : "Número de modelo, o - para limpiar: ",
    )
    if (choice === "-") {
      await admin.setDefault(undefined)
      out("Default eliminado.")
      return
    }
    const index = choice === "" && models.length === 1 ? 0 : Number(choice) - 1
    if (!Number.isInteger(index) || index < 0 || index >= models.length) {
      throw new Error("invalid model")
    }
    await admin.setDefault(models[index])
    out(`Default: ${models[index].provider}/${models[index].model}`)
  }
  async function login(): Promise<void> {
    const id = await ask("Id de ruta: ")
    if (!ports.readSecret) throw missingPortError("readSecret", "config")
    // Un lector de líneas de pipe puede haber consumido por adelantado la credencial. No competir
    // con él ni asumir que un host no interactivo desactiva el eco.
    if (input) throw new Error("login requires an interactive terminal")
    const secret = await ports.readSecret("Credencial (sin eco): ")
    if (!secret) {
      out("Login cancelado.")
      return
    }
    await admin.login(id, secret)
    out("Credencial guardada. Usa retry para conectar.")
  }
  try {
    await status()
    await detect()
    out("Los cambios confirmados se guardan inmediatamente; salir no los revierte.")
    while (true) {
      const action = (await ask(
        "Acción (estado, detectar, alta, editar, baja, default, retry, login, logout, salir): ",
      )).toLowerCase()
      try {
        switch (action) {
          case "estado":
          case "status":
            await status()
            break
          case "detectar":
          case "detect":
            await detect()
            break
          case "alta":
          case "create":
            await create()
            break
          case "editar":
          case "edit":
            await edit()
            break
          case "baja":
          case "remove": {
            const id = await ask("Id de ruta: ")
            const view = await admin.list()
            if (await yes(`¿Eliminar ${id}?`)) {
              await admin.remove(id)
              out(
                `Ruta ${id} eliminada.${
                  view.default?.provider === id ? " Default eliminado." : ""
                }`,
              )
            }
            break
          }
          case "default":
            await chooseDefault()
            break
          case "retry":
          case "connect":
            report(await admin.connect(await ask("Id de ruta: ")))
            break
          case "login":
            await login()
            break
          case "logout": {
            const id = await ask("Id de ruta: ")
            if (await yes(`¿Eliminar la credencial de ${id}?`)) report(await admin.logout(id))
            break
          }
          case "salir":
          case "exit":
          case "quit":
            return
          default:
            out("Acción desconocida.")
        }
      } catch (error) {
        if (error instanceof EndOfInput) throw error
        // No copiar excepciones de puertos o del admin: podrían contener secretos o cuerpos HTTP.
        diagnostic("No se pudo realizar la acción. Revisa los datos y vuelve a intentar.")
      }
    }
  } catch (error) {
    if (!(error instanceof EndOfInput)) throw error
  } finally {
    controller.abort()
    await input?.return?.()
  }
}
