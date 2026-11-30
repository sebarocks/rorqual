/** Datos de despliegue del arnés de Deno: LLM, tools y composiciones (M15.2, M13.1, M13.3). */
import {
  calculateTool,
  capabilitiesComposition,
  creatorComposition,
  credentialService,
  delegatingComposition,
  fileCredentialStore,
  homeLayout,
  type InstructionsOptions,
  jsonlApprovalRuleStore,
  llmCache,
  llmTransport,
  minimalCompositionEntry,
  modelService,
  resolveUserDirectory,
  type SkillsOptions,
  userSkillsRoots,
} from "@rorqual/harness"
import type { LaunchLayout, RootOptions } from "@rorqual/launcher"
import { openAiProvider } from "@rorqual/llm-openai"
import { openRouterProvider } from "@rorqual/llm-openrouter"
import { anthropicProvider } from "@rorqual/llm-anthropic"
import { googleProvider } from "@rorqual/llm-google"
import { probeSandbox, type SandboxSetup } from "@rorqual/sandbox"
import {
  denoCommandRunner,
  denoCredentialFileSystem,
  denoEnvironment,
  denoExtensionStore,
  denoFileSystem,
  denoMcpStdio,
  denoPathPort,
  denoPathStyle,
  denoSessionFileSystem,
} from "@rorqual/platform-deno"

/**
 * Allowlist de `shell` (D93): nombres exactos, sin rutas ni intérpretes.
 *
 * Es dato del despliegue, no del perfil: un perfil elige `capabilities`, pero no puede ampliar los
 * comandos que el host declara. La aprobación por clase `shell` sigue decidiendo en cada llamada.
 */
const SHELL_COMMANDS: readonly string[] = Object.freeze([
  "cat",
  "cp",
  "find",
  "git",
  "grep",
  "head",
  "ls",
  "mkdir",
  "mv",
  "rg",
  "rm",
  "sed",
  "tail",
  "wc",
])

/** Variables que el proceso hijo recibe; fuera de la lista arranca sin ellas. */
const SHELL_ENV: readonly string[] = Object.freeze([
  "HOME",
  "LANG",
  "LC_ALL",
  "PATH",
  "TERM",
  "TMPDIR",
  "USER",
])

/**
 * Entorno del que `shell` copia su allowlist.
 *
 * Sin `--allow-env` no hay entorno que ofrecer: el proceso arranca sin variables y el motivo no
 * cambia el arranque. Los ejemplos y el shebang ya piden el permiso.
 */
function shellEnvironment(): Readonly<Record<string, string>> {
  try {
    return denoEnvironment()
  } catch {
    return {}
  }
}

/** Lo que el despliegue aporta para montar `shell` en `capabilities` y en `creator`. */
const SHELL_OPTIONS = Object.freeze({
  runner: denoCommandRunner,
  shellCommands: SHELL_COMMANDS,
  envAllowlist: SHELL_ENV,
  environment: shellEnvironment,
})

export interface RootEnvironment {
  readonly apiKey?: string
  readonly model?: string
  readonly baseUrl?: string
  /** Credencial de la ruta `openrouter`; el valor nunca entra al perfil ni a `--show` (M3). */
  readonly openRouterApiKey?: string
  /** Modelo del despliegue para OpenRouter (`OPENROUTER_MODEL`). */
  readonly openRouterModel?: string
  /** Endpoint de OpenRouter (`OPENROUTER_BASE_URL`). */
  readonly openRouterBaseUrl?: string
  /** Credencial de la ruta `anthropic` (`ANTHROPIC_API_KEY`); el valor no entra a `--show` (M4). */
  readonly anthropicApiKey?: string
  /** Modelo del despliegue para Anthropic (`ANTHROPIC_MODEL`). */
  readonly anthropicModel?: string
  /** Endpoint de Anthropic (`ANTHROPIC_BASE_URL`); apunta la ruta a un proveedor compatible. */
  readonly anthropicBaseUrl?: string
  /** Credencial de la ruta `google` (`GOOGLE_API_KEY` o `GEMINI_API_KEY`). */
  readonly googleApiKey?: string
  /** Modelo del despliegue para Google (`GOOGLE_MODEL`). */
  readonly googleModel?: string
  /** Endpoint de Google (`GOOGLE_BASE_URL`). */
  readonly googleBaseUrl?: string
  /** Ventana de contexto del modelo, en tokens (M21.6): sin ella no hay indicador de uso. */
  readonly contextWindow?: string
  /**
   * Layout resuelto por el lanzador.
   *
   * Llega aquí y no se calcula antes porque `--local` y `--sessions` los interpreta el lanzador:
   * el store de extensiones y las instrucciones globales cuelgan de la misma raíz que las
   * sesiones. Sin layout —pruebas, `--help`— no hay home ni store y las composiciones siguen
   * siendo válidas.
   */
  readonly layout?: LaunchLayout
  /**
   * Contención ya probada por el host (Fase 16): el bin la resuelve con `containmentProbe` antes de
   * construir las `RootOptions`. Sin ella el lanzador no tiene backend y `workspace-write` falla
   * cerrado.
   */
  readonly containment?: SandboxSetup
}

/**
 * Construye las `RootOptions` desde el entorno del host.
 *
 * Sin `OPENAI_API_KEY` y `OPENAI_MODEL` el LLM falla al primer mensaje, pero `--help`, `--show`,
 * `serve` y `/health` siguen funcionando: la falta de credencial no impide arrancar.
 *
 * Registra las composiciones `minimal` (contexto sin herramientas), `capabilities` (agente de
 * trabajo), `delegating` (con subagentes) y `creator` (autoría y despliegue). Solo `minimal` existe
 * sin layout: las otras tres necesitan el workspace, y `creator` necesita además el store del perfil
 * del home. Con layout monta también las reglas persistentes en `layout.rules` (el home o, con
 * `--local`, `<workspace>/.rorqual`); sin esa raíz, `a`/`/approve workspace` falla cerrado. El
 * perfil elige por nombre; sin perfil rige el implícito del modo (`dev` en web, repl y acp) o
 * `minimal` cuando el modo no declara uno.
 */
export function rootOptions(environment: RootEnvironment = {}): RootOptions {
  const {
    apiKey,
    model,
    baseUrl,
    openRouterApiKey,
    openRouterModel,
    openRouterBaseUrl,
    anthropicApiKey,
    anthropicModel,
    anthropicBaseUrl,
    googleApiKey,
    googleModel,
    googleBaseUrl,
    contextWindow,
    layout,
    containment,
  } = environment
  const window = readContextWindow(contextWindow)
  // El default del despliegue: la primera ruta con modelo declarado, en el orden de llegada.
  const defaultRef = model !== undefined
    ? { provider: "openai", model }
    : openRouterModel !== undefined
    ? { provider: "openrouter", model: openRouterModel }
    : anthropicModel !== undefined
    ? { provider: "anthropic", model: anthropicModel }
    : googleModel !== undefined
    ? { provider: "google", model: googleModel }
    : undefined
  const instructions: InstructionsOptions = {
    fileSystem: denoFileSystem,
    ...(layout?.home === undefined
      ? {}
      : { globalFile: homeLayout(layout.home, denoPathStyle).instructions }),
  }
  // Skills (M24): el catálogo del proyecto sale del workspace; las raíces de usuario son dato del
  // despliegue y el harness no inventa rutas del host (D117).
  const skills: SkillsOptions = {
    fileSystem: denoFileSystem,
    userRoots: userSkillsRoots({
      ...(layout?.home === undefined ? {} : { home: layout.home }),
      userDirectory: resolveUserDirectory({
        environment: shellEnvironment(),
        pathStyle: denoPathStyle,
      }),
      pathStyle: denoPathStyle,
    }),
  }
  const extensionStore = layout?.home === undefined ? undefined : denoExtensionStore({
    home: layout.home,
  })
  // Reglas persistentes del workspace (M4b): viven en el home o, con `--local`, en
  // `<workspace>/.rorqual`; `layout.rules` ya resolvió esa raíz. Sin ella no se ofrece el
  // ámbito `workspace` y `a`/`/approve workspace` falla cerrado.
  const approvalRules = layout?.rules === undefined ? undefined : jsonlApprovalRuleStore({
    directory: layout.rules,
    workspace: layout.workspace,
    fileSystem: denoSessionFileSystem,
  })
  // La entrada `minimal` se comparte por las dos ramas: sólo una se usa.
  const minimalEntry = minimalCompositionEntry({ instructions, skills })
  // Credenciales (M0c): almacén en `<home>/credentials.json`, archivo y entorno. El valor no entra
  // al perfil, al `.jsonl` ni a `--show`; el servicio no se publica como key del árbol.
  const credentials = credentialService({
    ...(layout?.home === undefined ? {} : {
      store: fileCredentialStore({
        path: `${layout.home}/credentials.json`,
        fileSystem: denoCredentialFileSystem,
      }),
    }),
    fileSystem: denoCredentialFileSystem,
    environment: {
      ...shellEnvironment(),
      ...(apiKey === undefined ? {} : { OPENAI_API_KEY: apiKey }),
      ...(openRouterApiKey === undefined ? {} : { OPENROUTER_API_KEY: openRouterApiKey }),
      ...(anthropicApiKey === undefined ? {} : { ANTHROPIC_API_KEY: anthropicApiKey }),
      ...(googleApiKey === undefined ? {} : { GOOGLE_API_KEY: googleApiKey }),
    },
  })
  // Transporte y caché son del kernel (M0b): el host solo aporta `fetch`, el entorno del que sale
  // la credencial por referencia y la raíz de snapshots. Sin home no hay caché y `connect` no
  // persiste; sin red, los dialectos que la necesitan fallan cerrado. Se construyen antes de
  // `models` porque el resolutor los entrega a cada dialecto (M1a).
  const transport = llmTransport({
    fetch: globalThis.fetch.bind(globalThis),
    credential: (ref) => credentials.resolve(ref),
    audit: (line) =>
      console.error(
        `llm: ruta=${line.route} origen=${line.origin}${
          line.model === undefined ? "" : ` modelo=${line.model}`
        } estado=${line.status}`,
      ),
  })
  const cache = layout?.home === undefined ? undefined : llmCache({
    root: `${layout.home}/providers`,
    fileSystem: denoSessionFileSystem,
  })
  return {
    // El kernel resuelve modelos por ref (D275) y el plugin aporta ruta, catálogo y dialectos
    // (M1a). La clave se resuelve al usar (M0c), así que `providers login` funciona con el entorno
    // vacío; sin modelo no hay default y la sesión abre igual: el primer mensaje explica qué
    // configurar.
    models: modelService({
      providers: [
        ...openAiProvider({
          ...(model === undefined ? {} : { model }),
          ...(baseUrl === undefined ? {} : { baseUrl }),
          ...(window === undefined ? {} : { contextWindow: window }),
          onResponseError: ({ status, body }) => console.error(`llm: HTTP ${status} ${body}`),
        }),
        openRouterProvider({
          ...(openRouterModel === undefined ? {} : { model: openRouterModel }),
          ...(openRouterBaseUrl === undefined ? {} : { baseUrl: openRouterBaseUrl }),
          onResponseError: ({ status, body }) => console.error(`llm: HTTP ${status} ${body}`),
        }),
        anthropicProvider({
          ...(anthropicModel === undefined ? {} : { model: anthropicModel }),
          ...(anthropicBaseUrl === undefined ? {} : { baseUrl: anthropicBaseUrl }),
          ...(window === undefined ? {} : { contextWindow: window }),
          onResponseError: ({ status, body }) => console.error(`llm: HTTP ${status} ${body}`),
        }),
        googleProvider({
          ...(googleModel === undefined ? {} : { model: googleModel }),
          ...(googleBaseUrl === undefined ? {} : { baseUrl: googleBaseUrl }),
          ...(window === undefined ? {} : { contextWindow: window }),
          onResponseError: ({ status, body }) => console.error(`llm: HTTP ${status} ${body}`),
        }),
      ],
      transport,
      ...(cache === undefined ? {} : { cache }),
      // El default conserva el flujo de OpenAI y después prueba las rutas nuevas en el orden en que
      // entraron (M4): OpenRouter, Anthropic y Google. El par se puede pedir con
      // `--provider`/`--model`; sin ninguna de las cuatro, la sesión abre y el primer mensaje falla.
      ...(defaultRef === undefined ? {} : { default: defaultRef }),
      missing:
        "Set OPENAI_MODEL, OPENROUTER_MODEL, ANTHROPIC_MODEL or GOOGLE_MODEL (and a credential with `providers login <route>`) before sending",
    }),
    transport,
    ...(cache === undefined ? {} : { cache }),
    credentials,
    tools: [calculateTool()],
    ...(containment?.backend === undefined ? {} : { containment: containment.backend }),
    ...(containment === undefined ? {} : { containmentVerdict: containment.verdict }),
    ...(approvalRules === undefined ? {} : { approvalRules }),
    sessionCompositions: layout === undefined ? [minimalEntry] : [
      minimalEntry,
      capabilitiesComposition({
        workspace: layout.workspace,
        fileSystem: denoFileSystem,
        pathPort: denoPathPort,
        instructions,
        skills,
        ...SHELL_OPTIONS,
        web: true,
        // MCP por sesión (M23): los servidores que el cliente asocie al alta se montan
        // con el transporte del host y se cierran con la sesión.
        mcp: { stdio: denoMcpStdio, diagnostics: (line: string) => console.error(line) },
        ...(extensionStore === undefined ? {} : { extensionStore }),
      }),
      delegatingComposition({
        workspace: layout.workspace,
        fileSystem: denoFileSystem,
        pathPort: denoPathPort,
        instructions,
        skills,
        ...SHELL_OPTIONS,
        web: true,
        mcp: { stdio: denoMcpStdio, diagnostics: (line: string) => console.error(line) },
        ...(extensionStore === undefined ? {} : { extensionStore }),
      }),
      // El Creator es una composición registrada, no un modo: el perfil la elige por nombre
      // (D161). Necesita el store del perfil, así que solo existe cuando hay home.
      ...(extensionStore === undefined ? [] : [
        creatorComposition({
          workspace: layout.workspace,
          fileSystem: denoFileSystem,
          pathPort: denoPathPort,
          instructions,
          skills,
          ...SHELL_OPTIONS,
          web: true,
          extensionStore,
        }),
      ]),
    ],
    events: { onError: (error: unknown) => console.error("observer error:", error) },
  }
}

/** Lo que el bin aporta al probe de contención. */
export interface ContainmentProbeOptions {
  /** Binario de `bwrap`; el bin resuelve `RORQUAL_BWRAP`. */
  readonly binary?: string
  /** Directorio de trabajo del probe: el workspace del host. */
  readonly cwd: string
  /** Plazo del probe; el paquete usa 5 s por defecto. */
  readonly timeoutMs?: number
}

/**
 * Probe del sandbox con el runner y el SO de este host (Fase 16).
 *
 * Lo llama el bin como parte de la fuente de `RootOptions`: así el probe corre solo cuando el
 * arranque necesita el árbol —`--show` o montar— y no en `--help`, `--version` o `--list-modes`. El
 * binario entra por `binary` (el bin resuelve `RORQUAL_BWRAP`); sin él se usa `bwrap` del `PATH`.
 */
export function containmentProbe(options: ContainmentProbeOptions): Promise<SandboxSetup> {
  return probeSandbox({
    runner: denoCommandRunner,
    platform: Deno.build.os,
    binary: options.binary,
    cwd: options.cwd,
    timeoutMs: options.timeoutMs,
  })
}

/**
 * Ventana de contexto declarada por el despliegue (M21.6).
 *
 * El harness no tiene catálogo de modelos: la ventana es un dato del operador. Un valor que no sea
 * un entero positivo se ignora —la sesión sigue sin indicador de uso— en vez de romper el arranque,
 * y **no se adivina**: un número mayor que el real retrasa la compactación y la petición al modelo
 * acaba fallando.
 */
function readContextWindow(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 1) {
    console.error(`llm: RORQUAL_CONTEXT_WINDOW must be a positive integer, got "${raw}"`)
    return undefined
  }
  return value
}
