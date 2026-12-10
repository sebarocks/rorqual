/**
 * Datos de despliegue de los arneses de Node y Bun: LLM, tools y composiciones (M15.2, M13.1,
 * M13.3, D313).
 *
 * El mapa de composiciones y el cableado son los mismos en los dos runtimes; lo único que cambia es
 * el bundle de puertos de `HostPlatform`.
 */
import {
  calculateTool,
  capabilitiesComposition,
  creatorComposition,
  credentialService,
  delegatingComposition,
  fileCredentialStore,
  homeLayout,
  type HomeRoots,
  type InstructionsOptions,
  jsonlApprovalRuleStore,
  llmCache,
  llmTransport,
  minimalCompositionEntry,
  resolveUserDirectory,
  type SkillsOptions,
  userSkillsRoots,
} from "@rorqual/harness"
import { a2uiComposition, type LaunchLayout, type RootOptions } from "@rorqual/launcher"
import { llmAudit, providerDeployment } from "@rorqual/providers"
import { probeSandbox, type SandboxSetup } from "@rorqual/sandbox"
import process from "node:process"
import { bunHostPlatform, type HostPlatform, nodeHostPlatform } from "./platform.ts"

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

export interface RootEnvironment {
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
 * Construye las `RootOptions` de un host. Las rutas solo salen de `providers.json`; sin el archivo,
 * el registro queda vacío. Los modos de agente aplican preflight y la web puede arrancar para ofrecer
 * onboarding.
 *
 * Registra las composiciones `minimal` (contexto sin herramientas), `capabilities` (agente de
 * trabajo), `delegating` (con subagentes) y `creator` (autoría y despliegue). Solo `minimal` existe
 * sin layout: las otras tres necesitan el workspace, y `creator` necesita además el store del perfil
 * del home. Con layout monta también las reglas persistentes en `layout.rules` (el home o, con
 * `--local`, `<workspace>/.rorqual`); sin esa raíz, `a`/`/approve workspace` falla cerrado. El
 * perfil elige por nombre; sin perfil rige el implícito del modo (`dev` en web, repl y acp) o
 * `minimal` cuando el modo no declara uno.
 */
function createRootOptions(
  platform: HostPlatform,
): (environment?: RootEnvironment) => RootOptions {
  // El entorno del que `shell` copia su allowlist. El host lo lee del proceso, sin permiso aparte.
  const shellEnvironment = platform.environment
  const shellOptions = Object.freeze({
    runner: platform.commandRunner,
    shellCommands: SHELL_COMMANDS,
    envAllowlist: SHELL_ENV,
    environment: shellEnvironment,
  })
  return (environment: RootEnvironment = {}): RootOptions => {
    const { layout, containment } = environment
    const roots: string | HomeRoots | undefined = layout === undefined
      ? undefined
      : layout.config !== undefined &&
          layout.data !== undefined &&
          layout.cache !== undefined &&
          layout.state !== undefined
      ? {
        config: layout.config,
        data: layout.data,
        cache: layout.cache,
        state: layout.state,
        source: "xdg",
      }
      : layout.home
    const home = roots === undefined ? undefined : homeLayout(roots, platform.pathStyle)
    const instructions: InstructionsOptions = {
      fileSystem: platform.fileSystem,
      ...(home === undefined ? {} : { globalFile: home.instructions }),
    }
    // Skills (M24): el catálogo del proyecto sale del workspace; las raíces de usuario son dato del
    // despliegue y el harness no inventa rutas del host (D117, D319).
    const skills: SkillsOptions = {
      fileSystem: platform.fileSystem,
      userRoots: userSkillsRoots({
        ...(roots === undefined ? {} : { home: roots }),
        userDirectory: resolveUserDirectory({
          environment: shellEnvironment(),
          pathStyle: platform.pathStyle,
        }),
        pathStyle: platform.pathStyle,
      }),
    }
    const extensionStore = home === undefined ? undefined : platform.extensionStore({
      configHome: home.config,
      dataHome: home.data,
    })
    // Reglas persistentes del workspace (M4b): viven en el home o, con `--local`, en
    // `<workspace>/.rorqual`; `layout.rules` ya resolvió esa raíz. Sin ella no se ofrece el
    // ámbito `workspace` y `a`/`/approve workspace` falla cerrado.
    const approvalRules = layout?.rules === undefined ? undefined : jsonlApprovalRuleStore({
      directory: layout.rules,
      workspace: layout.workspace,
      fileSystem: platform.sessionFileSystem,
    })
    // La entrada `minimal` se comparte por las dos ramas: sólo una se usa.
    const minimalEntry = minimalCompositionEntry({ instructions, skills })
    // Credenciales (M0c): almacén en `<config>/credentials.json`, archivo y entorno. El valor no
    // entra al perfil, al `.jsonl` ni a `--show`; el servicio no se publica como key del árbol.
    const credentials = credentialService({
      ...(home === undefined ? {} : {
        store: fileCredentialStore({
          path: home.credentials,
          fileSystem: platform.credentialFileSystem,
        }),
      }),
      fileSystem: platform.credentialFileSystem,
      environment: shellEnvironment(),
    })
    // Transporte y caché son del kernel (M0b): el host solo aporta `fetch`, el entorno del que sale
    // la credencial por referencia y la raíz de snapshots. Sin home no hay caché y `connect` no
    // persiste; sin red, los dialectos que la necesitan fallan cerrado. Se construyen antes de
    // `models` porque el resolutor los entrega a cada dialecto (M1a).
    const transport = llmTransport({
      fetch: globalThis.fetch.bind(globalThis),
      credential: (ref) => credentials.resolve(ref),
      // La línea de auditoría es diagnóstico opt-in: sin `--verbose` no ensucia la salida.
      audit: llmAudit(layout?.verbose === true),
    })
    const cache = home === undefined ? undefined : llmCache({
      root: home.cache,
      fileSystem: platform.sessionFileSystem,
    })
    const capabilityOptions = layout === undefined ? undefined : {
      workspace: layout.workspace,
      fileSystem: platform.fileSystem,
      pathPort: platform.pathPort,
      instructions,
      skills,
      ...shellOptions,
      web: true,
      // MCP por sesión (M23): los servidores que el cliente asocie al alta se montan
      // con el transporte del host y se cierran con la sesión.
      mcp: { stdio: platform.mcpStdio, diagnostics: (line: string) => console.error(line) },
      ...(extensionStore === undefined ? {} : { extensionStore }),
    }

    const deployment = providerDeployment({
      home: home?.config,
      environment: shellEnvironment(),
      fileSystem: platform.credentialFileSystem,
      credentials,
      transport,
      cache,
    })

    return {
      models: deployment.models,
      providerAdmin: deployment.admin,
      transport,
      ...(cache === undefined ? {} : { cache }),
      credentials,
      tools: [calculateTool()],
      ...(containment?.backend === undefined ? {} : { containment: containment.backend }),
      ...(containment === undefined ? {} : { containmentVerdict: containment.verdict }),
      ...(approvalRules === undefined ? {} : { approvalRules }),
      sessionCompositions: layout === undefined ? [minimalEntry] : [
        minimalEntry,
        capabilitiesComposition(capabilityOptions!),
        // A2UI: las mismas capacidades más la tool `render_ui` (D293). Solo la monta el perfil
        // `a2ui`, que es el implícito del modo `web-a2ui`.
        a2uiComposition(capabilityOptions!),
        delegatingComposition(capabilityOptions!),
        // El Creator es una composición registrada, no un modo: el perfil la elige por nombre
        // (D161). Necesita el store del perfil, así que solo existe cuando hay home.
        ...(extensionStore === undefined ? [] : [
          creatorComposition({
            workspace: layout.workspace,
            fileSystem: platform.fileSystem,
            pathPort: platform.pathPort,
            instructions,
            skills,
            ...shellOptions,
            web: true,
            extensionStore,
          }),
        ]),
      ],
      events: { onError: (error: unknown) => console.error("observer error:", error) },
    }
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
function createContainmentProbe(
  platform: HostPlatform,
): (options: ContainmentProbeOptions) => Promise<SandboxSetup> {
  return (options: ContainmentProbeOptions): Promise<SandboxSetup> =>
    probeSandbox({
      runner: platform.commandRunner,
      platform: process.platform,
      binary: options.binary,
      cwd: options.cwd,
      timeoutMs: options.timeoutMs,
    })
}

/** `RootOptions` del host Node. */
export const rootOptions = createRootOptions(nodeHostPlatform)

/** `RootOptions` del host Bun. */
export const bunRootOptions = createRootOptions(bunHostPlatform)

/** Probe de contención del host Node. */
export const containmentProbe = createContainmentProbe(nodeHostPlatform)

/** Probe de contención del host Bun. */
export const bunContainmentProbe = createContainmentProbe(bunHostPlatform)
