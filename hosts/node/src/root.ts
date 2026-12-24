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
  fileWebSearchConfigStore,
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
  webSearchAdmin,
} from "@rorqual/harness"
import { a2uiComposition, type LaunchLayout, type RootOptions } from "@rorqual/launcher"
import { llmAudit, providerDeployment } from "@rorqual/providers"
import { resolveNodeMxcExec } from "./mxc-resolve.ts"
import { type MxcRunnerCommand, probeSandbox, type SandboxSetup } from "@rorqual/sandbox"
import { existsSync } from "node:fs"
import process from "node:process"
import { fileURLToPath } from "node:url"
import { bunHostPlatform, type HostPlatform, nodeHostPlatform } from "./platform.ts"

/**
 * Allowlist de `shell` (D93): nombres exactos, sin rutas ni intérpretes.
 *
 * Es dato del despliegue, no del perfil: un perfil elige `capabilities`, pero no puede ampliar los
 * comandos que el host declara. La aprobación por clase `shell` sigue decidiendo en cada llamada.
 */
const SHELL_COMMANDS_POSIX: readonly string[] = Object.freeze([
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

/** En Windows añade utilidades estándar no intérpretes (`findstr`, `where`) junto a las POSIX. */
const SHELL_COMMANDS_WINDOWS: readonly string[] = Object.freeze([
  ...SHELL_COMMANDS_POSIX,
  "findstr",
  "where",
])

/** Variables POSIX que el proceso hijo recibe; fuera de la lista arranca sin ellas. */
const SHELL_ENV_POSIX: readonly string[] = Object.freeze([
  "HOME",
  "LANG",
  "LC_ALL",
  "PATH",
  "TERM",
  "TMPDIR",
  "USER",
])

/** Variables Windows mínimas (MXC exige `SYSTEMROOT` y `LOCALAPPDATA`, además del entorno base). */
const SHELL_ENV_WINDOWS: readonly string[] = Object.freeze([
  "COMSPEC",
  "LOCALAPPDATA",
  "PATH",
  "PATHEXT",
  "PROGRAMFILES",
  "PROGRAMFILES(X86)",
  "SYSTEMDRIVE",
  "SYSTEMROOT",
  "TEMP",
  "TMP",
  "USERPROFILE",
  "WINDIR",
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
  const shellCommands = platform.pathStyle === "win32"
    ? SHELL_COMMANDS_WINDOWS
    : SHELL_COMMANDS_POSIX
  const shellEnvAllowlist = platform.pathStyle === "win32" ? SHELL_ENV_WINDOWS : SHELL_ENV_POSIX
  const shellOptions = Object.freeze({
    runner: platform.commandRunner,
    shellCommands,
    envAllowlist: shellEnvAllowlist,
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
    const deployment = providerDeployment({
      home: home?.config,
      environment: shellEnvironment(),
      fileSystem: platform.credentialFileSystem,
      credentials,
      transport,
      cache,
    })
    const searchAdmin = webSearchAdmin({
      ...(home === undefined ? {} : {
        store: fileWebSearchConfigStore({
          path: home.webSearch,
          fileSystem: platform.credentialFileSystem,
        }),
      }),
      credentials,
      environment: shellEnvironment(),
      models: deployment.models,
    })
    const webSearch = {
      resolve: () => searchAdmin.resolveSession(),
    }
    const capabilityOptions = layout === undefined ? undefined : {
      workspace: layout.workspace,
      fileSystem: platform.fileSystem,
      pathPort: platform.pathPort,
      instructions,
      skills,
      ...shellOptions,
      web: true,
      webSearch,
      // MCP por sesión (M23): los servidores que el cliente asocie al alta se montan
      // con el transporte del host y se cierran con la sesión.
      mcp: { stdio: platform.mcpStdio, diagnostics: (line: string) => console.error(line) },
      ...(extensionStore === undefined ? {} : { extensionStore }),
    }

    return {
      models: deployment.models,
      providerAdmin: deployment.admin,
      webSearchAdmin: searchAdmin,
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
            webSearch,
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
  /** Binario de `bwrap` en Linux; el bin resuelve `RORQUAL_BWRAP`. */
  readonly binary?: string
  /** Binario de `wxc-exec.exe` en Windows; el bin resuelve `RORQUAL_MXC_EXEC`. */
  readonly mxcExec?: string
  /** Versión del contrato MXC en Windows; el bin resuelve `RORQUAL_MXC_CONTRACT`. */
  readonly mxcContract?: string
  /** Directorio de trabajo del probe: el workspace del host. */
  readonly cwd: string
  /** Plazo del probe; el paquete usa 5 s por defecto. */
  readonly timeoutMs?: number
}

/**
 * Construye la invocación del puente `mxc-runner` para Node o Bun.
 *
 * Funciona tanto desde el repositorio fuente (`.ts`, añadiendo el loader/tsconfig local si existe)
 * como desde el artefacto npm compilado (`dist/src/mxc-runner.js`, sin flags extra).
 */
export function nodeMxcRunnerCommand(runtime: "node" | "bun" = "node"): MxcRunnerCommand {
  const fromSource = import.meta.url.endsWith(".ts")
  const runnerPath = fileURLToPath(
    new URL(fromSource ? "./mxc-runner.ts" : "./mxc-runner.js", import.meta.url),
  )
  if (runtime === "bun") {
    if (fromSource) {
      const tsconfigPath = fileURLToPath(
        new URL("../../../tools/bun/tsconfig.json", import.meta.url),
      )
      if (existsSync(tsconfigPath)) {
        return Object.freeze({
          command: process.execPath,
          args: Object.freeze(["run", "--tsconfig-override", tsconfigPath, runnerPath]),
        })
      }
    }
    return Object.freeze({
      command: process.execPath,
      args: Object.freeze(["run", runnerPath]),
    })
  }
  if (fromSource) {
    const loaderPath = fileURLToPath(
      new URL("../../../tools/node/examples.mjs", import.meta.url),
    )
    if (existsSync(loaderPath)) {
      return Object.freeze({
        command: process.execPath,
        args: Object.freeze(["--import", loaderPath, runnerPath]),
      })
    }
  }
  return Object.freeze({
    command: process.execPath,
    args: Object.freeze([runnerPath]),
  })
}

/** Selecciona variables de entorno por nombre sin distinguir mayúsculas (Windows). */
function pickCaseInsensitiveEnv(
  source: Readonly<Record<string, string>>,
  allowlist: readonly string[],
): Readonly<Record<string, string>> {
  const byUpper = new Map<string, string>()
  for (const key of Object.keys(source)) {
    const value = source[key]
    if (typeof value !== "string") continue
    const upper = key.toUpperCase()
    if (!byUpper.has(upper)) byUpper.set(upper, value)
  }
  const entries: [string, string][] = []
  for (const name of allowlist) {
    const value = byUpper.get(name.toUpperCase())
    if (value !== undefined) entries.push([name, value])
  }
  return Object.fromEntries(entries)
}

/**
 * Probe del sandbox con el runner y el SO de este host (Fase 16, P37).
 *
 * Lo llama el bin como parte de la fuente de `RootOptions`: así el probe corre solo cuando el
 * arranque necesita el árbol —`--show` o montar— y no en `--help`, `--version` o `--list-modes`.
 * En Linux usa `binary` (`RORQUAL_BWRAP`); en Windows usa `mxcExec` (`RORQUAL_MXC_EXEC`),
 * `mxcContract` (`RORQUAL_MXC_CONTRACT`) y `nodeMxcRunnerCommand`.
 */
function createContainmentProbe(
  platform: HostPlatform,
  runtime: "node" | "bun",
): (options: ContainmentProbeOptions) => Promise<SandboxSetup> {
  return (options: ContainmentProbeOptions): Promise<SandboxSetup> => {
    const isWindows = process.platform === "win32"
    const mxcExec = isWindows ? resolveNodeMxcExec({ explicit: options.mxcExec }) : options.mxcExec
    return probeSandbox({
      runner: platform.commandRunner,
      platform: process.platform,
      binary: options.binary,
      ...(isWindows
        ? {
          mxcExec,
          mxcContract: options.mxcContract,
          mxcRunner: nodeMxcRunnerCommand(runtime),
          env: pickCaseInsensitiveEnv(platform.environment(), SHELL_ENV_WINDOWS),
        }
        : {}),
      cwd: options.cwd,
      timeoutMs: options.timeoutMs,
    })
  }
}

/** `RootOptions` del host Node. */
export const rootOptions = createRootOptions(nodeHostPlatform)

/** `RootOptions` del host Bun. */
export const bunRootOptions = createRootOptions(bunHostPlatform)

/** Probe de contención del host Node. */
export const containmentProbe = createContainmentProbe(nodeHostPlatform, "node")

/** Probe de contención del host Bun. */
export const bunContainmentProbe = createContainmentProbe(bunHostPlatform, "bun")
