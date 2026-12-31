/**
 * Composición por defecto de la sesión (M8).
 *
 * Es el «bundle en código» de Rorqual: agrupa las piezas de contexto que un entrypoint quiere casi
 * siempre, sin un loader declarativo. El orden importa poco —la activación depende de los servicios
 * y las secciones llevan `order` explícito—, pero el agente va al final para que el resto de
 * componentes estén activos cuando empiece a consumir el prompt.
 *
 * Un despliegue puede usar esto tal cual, pasar opciones, omitir piezas (`instructions: false`) o
 * componer a mano su propia lista. La fuente de verdad sigue siendo el código; los perfiles (M13)
 * serán la capa de configuración por encima.
 */
import type { Component } from "./contracts.ts"
import { agentComponent, type AgentOptions } from "./agent.ts"
import { approvalComponent } from "./capabilities/approval.ts"
import { environmentContextComponent, type EnvironmentOptions } from "./capabilities/environment.ts"
import { staticBuilder } from "./capabilities/extension-build.ts"
import { authoringTools } from "./capabilities/extension-authoring.ts"
import { authoringBuildCacheComponent } from "./capabilities/extension-build-cache.ts"
import { extensionHostComponent } from "./capabilities/extensions.ts"
import { tryExtensionTool } from "./capabilities/extension-try.ts"
import {
  installExtensionTool,
  listExtensionsTool,
  removeExtensionTool,
} from "./capabilities/extension-tools.ts"
import { fsProvider } from "./capabilities/fs.ts"
import {
  fsByteTools,
  fsDirTools,
  fsLinkTools,
  fsMoveTools,
  fsPatchTools,
  fsTools,
  fsWriteTools,
} from "./capabilities/fs-tools.ts"
import { fsObservationPolicy } from "./capabilities/fs-observation.ts"
import { localFileSystemBackend, type LocalFileSystemPort } from "./capabilities/fs-local.ts"
import { mcpSessionComponent, type McpSessionOptions } from "./capabilities/mcp-session.ts"
import type { PathPort } from "./capabilities/paths.ts"
import { type CommandRunner, shellProvider, shellTools } from "./capabilities/shell.ts"
import { subagentComponent, subagentTool } from "./capabilities/subagent.ts"
import { webProvider, webTools } from "./capabilities/web.ts"
import {
  webSearchProvider,
  type WebSearchProviderOptions,
  webSearchTools,
} from "./capabilities/web-search.ts"
import { instructionsComponent, type InstructionsOptions } from "./capabilities/instructions.ts"
import { skillsComponent, type SkillsOptions } from "./capabilities/skills.ts"
import { tokenMeterComponent, type TokenMeterOptions } from "./capabilities/meter.ts"
import { compactionComponent, type CompactionOptions } from "./capabilities/compaction.ts"
import { promptComponent, type PromptOptions } from "./capabilities/prompt.ts"
import { PROMPT_ORDERS } from "./prompt.ts"
import type {
  ApprovalOutcome,
  ApprovalPolicy,
  BuilderPort,
  ExtensionStoreFactory,
  FsBackend,
  SubagentPreset,
} from "./contracts.ts"

export interface DefaultCompositionOptions {
  readonly prompt?: PromptOptions
  readonly environment?: EnvironmentOptions
  /** Instrucciones del proyecto; `false` las omite. Sin `fileSystem` no aportan sección. */
  readonly instructions?: InstructionsOptions | false
  /** Skills conforme a Agent Skills; `false` las omite. Sin `fileSystem` no hay catálogo. */
  readonly skills?: SkillsOptions | false
  /** Medidor de tokens; sin ventana declarada mide pero no compara con un límite. */
  readonly meter?: TokenMeterOptions
  /** Compactación; `false` la omite y `/compact` queda sin servicio. */
  readonly compaction?: CompactionOptions | false
  /** El agente; `false` lo omite, para que otra composición lo coloque al final (M13.3). */
  readonly agent?: AgentOptions | false
}

/**
 * Devuelve el árbol base de sesión: prompt, entorno, instrucciones y agente.
 *
 * Lo comparten `minimal`, `capabilities`, `delegating` y `creator`; `default` no es un nombre
 * registrado desde M19, cuando la composición base pasó a llamarse `minimal`.
 *
 * La compactación se monta por defecto porque requiere el árbol durable del store: una composición
 * sobre `memorySessionProvider` falla cerrado en vez de fingir que compacta.
 */
export function defaultComposition(
  options: DefaultCompositionOptions = {},
): readonly Component[] {
  return defaultNodes(options).map((node) => node.component)
}

/** Los mismos componentes de `defaultComposition`, cada uno con su id para el cierre. */
export function defaultNodes(
  options: DefaultCompositionOptions = {},
): readonly SessionNode[] {
  return [
    sessionNode("prompt", promptComponent(options.prompt ?? {})),
    sessionNode("environment", environmentContextComponent(options.environment ?? {})),
    ...(options.instructions === false
      ? []
      : [sessionNode("instructions", instructionsComponent(options.instructions ?? {}))]),
    ...(options.skills === false
      ? []
      : [sessionNode("skills", skillsComponent(options.skills ?? {}))]),
    sessionNode("meter", tokenMeterComponent(options.meter ?? {})),
    ...(options.compaction === false
      ? []
      : [sessionNode("compaction", compactionComponent(options.compaction ?? {}))]),
    ...(options.agent === false ? [] : [sessionNode("agent", agentComponent(options.agent ?? {}))]),
  ]
}

/** Opciones por capacidad que una composición acepta de un perfil (M13.3). */
export type CapabilityOptions = Readonly<Record<string, Readonly<Record<string, unknown>>>>

/**
 * Un nodo del árbol de sesión (A1, D211).
 *
 * El id es la identidad del nodo en el cierre y lo que `--show` imprime; las claves que ordenan son
 * las del componente —`inject`/`provide`—, no una segunda declaración. El lanzador resuelve el
 * cierre y monta en ese orden, así que el orden deja de ser una lista escrita a mano.
 */
export interface SessionNode {
  readonly id: string
  readonly component: Component
}

/** Un nodo con su id. */
export function sessionNode(id: string, component: Component): SessionNode {
  return { id, component }
}

/**
 * Claves que el store publica en el contexto de cada sesión antes de montar su árbol.
 *
 * No salen de los componentes raíz: las publica el store por sesión. El cierre del lanzador las
 * cuenta como disponibles para no declarar como error del plan algo que el store entrega. `llm` está
 * aquí porque la sesión monta su proyección atada a la ref (D275): la raíz ya no publica un `llm`
 * de proceso. `rules` y `containment` quedan fuera a propósito: el store solo las publica si el
 * despliegue las aporta, y un componente que las inyecte tiene que exigirlas de verdad.
 */
export const SESSION_STORE_KEYS: readonly string[] = Object.freeze(["session", "audit", "llm"])

/**
 * Una composición de sesión **registrada en código** (M13.3; nodos por A1, D211).
 *
 * El perfil elige una entrada por nombre y fija las opciones que esa entrada declara; no aporta
 * módulos ni rutas (R1, R2). `kinds` son las clases de operación que puede producir —`shell`,
 * `fs.write`, `web.mutate`, `extension.install`— y acotan las claves de la tabla de aprobación.
 */
export interface SessionCompositionEntry {
  readonly name: string
  readonly description: string
  /** Clases de operación que la composición puede producir; acotan `approval.policy`. */
  readonly kinds?: readonly string[]
  /** Valida y normaliza las opciones del perfil; una clave que no monta es un error. */
  readonly options?: (raw: CapabilityOptions) => CapabilityOptions
  /**
   * Árbol de sesión, con las opciones ya validadas y en orden de declaración.
   *
   * Devuelve nodos y no componentes: el id es lo que el cierre ordena y lo que `--show` imprime.
   * El orden de la lista solo decide el desempate entre nodos sin arista.
   */
  readonly build: (options: CapabilityOptions) => readonly SessionNode[]
}

/**
 * Entrada `minimal`: el contexto del entrypoint, sin opciones por capacidad.
 *
 * Es la composición que queda cuando no hay perfil, y su nombre dice lo que monta. El perfil
 * implícito lo decide el lanzador: `web`, `repl` y `acp` aplican `dev` cuando no se pasa
 * `--profile` (M19).
 */
export function minimalCompositionEntry(
  options: DefaultCompositionOptions = {},
  description =
    "Contexto de sesión: prompt, entorno, instrucciones, medidor, compactación y agente.",
): SessionCompositionEntry {
  return { name: "minimal", description, build: () => defaultNodes(options) }
}

/** Lo que el despliegue aporta a la composición de capacidades. */
export interface CapabilitiesCompositionOptions {
  /** Raíz de `fs` y del `cwd` de `shell`: el workspace del host. */
  readonly workspace: string
  /**
   * Puerto de filesystem local. Obligatorio salvo que el despliegue inyecte `fsBackend` (D251), y
   * necesario mientras la composición aporte instrucciones o skills, que son sus otros consumidores.
   */
  readonly fileSystem?: LocalFileSystemPort
  /** Puerto de rutas del `cwd` de `shell`; suele ser el mismo `fileSystem`. */
  readonly pathPort?: PathPort
  /**
   * Backend de `fs` del despliegue (D251).
   *
   * Sin él se construye `localFileSystemBackend` sobre `fileSystem`. Un backend sin filesystem local
   * —R2, OPFS— se inyecta aquí y la composición monta solo las familias que sus features permiten
   * (D252); el contrato de plataforma no cambia.
   */
  readonly fsBackend?: FsBackend
  /** Necesario solo si se declaran `shellCommands`. */
  readonly runner?: CommandRunner
  /** Allowlist de comandos. Sin ella, `shell` no se monta. */
  readonly shellCommands?: readonly string[]
  /**
   * Monta `web`. También se monta si se declara `webHosts` (camino anterior).
   *
   * Con `web: true` y sin `webHosts` la red es abierta; `webHosts` es un **tope opcional** para un
   * despliegue que necesite restringir hosts.
   */
  readonly web?: boolean
  /** Allowlist de hosts; declararla monta `web` y acota los hosts. Omitida, todos. */
  readonly webHosts?: readonly string[]
  /**
   * Monta `webSearch` (D327). Por defecto se activa cuando `web` está montado (`web: true` o
   * `webHosts`) en modo cascada; pasar `false` lo omite y pasar un objeto aporta el backend o
   * resolutor de nivel 1.
   */
  readonly webSearch?:
    | boolean
    | Pick<
      WebSearchProviderOptions,
      "backend" | "resolveBackend" | "resolve" | "providerFallback" | "fetch"
    >
  /** Variables que el proceso hijo recibe; por defecto ninguna. */
  readonly envAllowlist?: readonly string[]
  readonly environment?: () => Readonly<Record<string, string>>
  /** Store de extensiones de la sesión. Sin él, el host no se monta. */
  readonly extensionStore?: ExtensionStoreFactory
  /** Clases extra que producen las tools del despliegue. */
  readonly kinds?: readonly string[]
  readonly instructions?: InstructionsOptions | false
  /** Skills del proyecto y del usuario; sin puerto, el componente es inerte (M24). */
  readonly skills?: SkillsOptions | false
  /**
   * MCP por sesión (M23).
   *
   * Con este puerto, la composición monta los servidores que el cliente asocie a cada sesión; sin
   * él, `SessionConfig.mcpServers` se ignora y la sesión nace igual. Es una decisión del
   * despliegue: montar un servidor MCP ejecuta un proceso con el entorno que le pase el cliente.
   */
  readonly mcp?: McpSessionOptions
}

/** Claves de opción que el perfil puede fijar por capacidad. */
const CAPABILITY_KEYS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  fs: ["maxBytes", "maxEntries"],
  shell: ["timeoutMs", "maxOutputBytes"],
  web: ["timeoutMs", "maxBytes", "maxBodyBytes", "maxRedirects", "methods"],
  webSearch: [
    "timeoutMs",
    "maxResults",
    "maxSnippetChars",
    "maxSearchesPerTurn",
    "maxResponseBytes",
    "providerFallback",
  ],
  approval: ["policy", "auto", "timeoutMs", "defaultOutcome"],
  extensions: ["maxExtensions"],
  compaction: ["reserveTokens", "keepRecentTokens", "contextWindowTokens", "charsPerToken"],
  meter: ["contextWindowTokens", "charsPerToken"],
  instructions: ["fileNames", "maxBytes"],
  skills: ["maxSkills", "descriptionChars", "maxBytes", "maxFileBytes"],
})

/**
 * Composición de capacidades: el agente de trabajo (M13.3).
 *
 * Monta `approval`, `fs` escribible con sus tools y las extensiones cuando hay store; `web` si el
 * despliegue lo pide (`web: true`), con red abierta salvo que declare `webHosts`, y `shell` solo si
 * declara su allowlist, porque D117 las asigna al entrypoint y el perfil no puede inventar red ni
 * comandos. El contexto de `default` va después de los proveedores
 * y el agente al final, para que el host de extensiones quede entre los proveedores que un
 * artefacto puede inyectar y el agente (D118, §6.3 del modelo).
 *
 * No monta el builder ni las tools de instalación: consultar es de todos, desplegar es del Creator
 * (Q3 del plan de M16).
 */
export function capabilitiesComposition(
  options: CapabilitiesCompositionOptions,
): SessionCompositionEntry {
  return sessionEntry(options, {
    name: "capabilities",
    description:
      "Agente de trabajo: aprobación, fs escribible con tools, extensiones y, si el despliegue lo declara, web y shell.",
  })
}

/**
 * Composición Creator: el agente que despliega extensiones (M16.4, D161).
 *
 * Es una **composición registrada**, no un modo del lanzador: el perfil la elige por nombre. Monta
 * lo mismo que `capabilities` —aprobación, `fs` escribible, `web`/`shell` si el despliegue los
 * declara— más el host de extensiones, las tools de despliegue, el plugin de autoría con su builder
 * y el agente al final. Es la composición más peligrosa del producto: puede escribir en el perfil y
 * construir artefactos, así que no se monta en el perfil ordinario.
 *
 * El builder es el de referencia salvo que el despliegue inyecte otro: el contrato es el mismo y el
 * Creator no necesita saber cuál es (D168).
 */
/**
 * Composición `delegating`: el agente de trabajo más el subagente (M11.4).
 *
 * Es `capabilities` con la capacidad `subagent` montada y una tool por preset: `subagent_explore`
 * (lectura) y `subagent_work` (escritura). Cada preset monta su propio `fs` en el árbol del hijo
 * con los puertos de este despliegue, así que la escritura del hijo autoriza contra la política del
 * hijo y no contra la del padre (D198). Es una entrada **opt-in**: un perfil la elige por nombre y
 * `capabilities` no cambia su superficie (D196).
 */
export function delegatingComposition(
  options: CapabilitiesCompositionOptions,
): SessionCompositionEntry {
  const base = capabilitiesComposition(options)
  return {
    name: "delegating",
    description:
      "Agente de trabajo con subagentes: exploración de solo lectura y trabajo sobre el workspace.",
    kinds: base.kinds ?? [],
    options: base.options,
    build(settings) {
      const presets = delegatingPresets(options)
      return [
        ...base.build(settings),
        // Turnos y cupo del hijo: la entrada de composición es donde vive el tope (D196). Los 250
        // turnos alinean al hijo con el presupuesto de delegación de Hermes (D308).
        sessionNode(
          "subagent",
          subagentComponent({ presets, kinds: base.kinds ?? [], maxTurns: 250, maxConcurrent: 4 }),
        ),
        ...presets.map((preset) =>
          sessionNode(
            `subagent-${preset.name}`,
            subagentTool({ name: `subagent_${preset.name}`, preset: preset.name }),
          )
        ),
      ]
    },
  }
}

/** Envuelve un árbol suelto con ids, para el azúcar `sessionComposition` del despliegue. */
export function sessionNodes(tree: Component | readonly Component[]): readonly SessionNode[] {
  const components = Array.isArray(tree) ? tree : [tree as Component]
  return components.map((component, index) => sessionNode(`node-${index + 1}`, component))
}

const EXPLORE_ROLE =
  "You are the exploration subagent. You can read the workspace and nothing else: you cannot " +
  "write files or run commands. Find what the task asks for, quote the paths you used, and answer " +
  "with what you found; if something is not there, say so instead of guessing."

const WORK_ROLE =
  "You are the work subagent. You can read, write and edit files inside the workspace and nothing " +
  "else: you cannot run commands. Make the change the task asks for, verify it by reading the " +
  "result, and answer with exactly what you changed."

/**
 * Los dos presets de v1.
 *
 * Montan `fs` con los puertos del despliegue y la misma raíz: la capacidad corre en el árbol del
 * hijo, así que su `authorize` lee el `approval` del hijo. `explore` no declara `kinds` porque no
 * produce ninguna operación guardada; `work` declara `fs.write`, que el resolvedor comprueba contra
 * los del padre.
 */
function delegatingPresets(
  options: CapabilitiesCompositionOptions,
): readonly SubagentPreset[] {
  // El hijo usa el mismo backend que el padre (D251): el inyectado se comparte, y el local se
  // construye con los mismos roots del workspace.
  const backend = () => fsBackendOf(options)
  const fileSystem = options.fileSystem
  // El hijo descubre con el mismo workspace y las mismas raíces que el padre: trabaja con el mismo
  // material, y `load_skill` es `seam`, así que también hereda la tool sin saltarse política (M24.3).
  const skills = options.skills === false ? undefined : options.skills ?? {}
  const shared = (): readonly Component[] => [
    environmentContextComponent(),
    ...(options.instructions === false || fileSystem === undefined ? [] : [
      instructionsComponent({
        ...(options.instructions ?? {}),
        fileSystem,
      }),
    ]),
    ...(skills === undefined || fileSystem === undefined
      ? []
      : [skillsComponent({ ...skills, fileSystem })]),
  ]
  return [
    {
      name: "explore",
      description: "Exploración de solo lectura del workspace.",
      kinds: [],
      tools: [],
      build: () => [
        presetPrompt(EXPLORE_ROLE),
        ...shared(),
        fsProvider({ backend: backend(), writable: false }),
        fsTools(),
      ],
    },
    {
      name: "work",
      description: "Trabajo sobre el workspace: leer, escribir y editar archivos.",
      kinds: ["fs.write", "fs.delete", "fs.patch"],
      tools: [],
      build: () => {
        const fs = backend()
        return [
          presetPrompt(WORK_ROLE),
          ...shared(),
          fsProvider({ backend: fs, writable: true }),
          // El hijo escribe en su propio árbol: la política de observación es suya y no ve las
          // lecturas del padre ni de otro subagente (D243).
          fsObservationPolicy(),
          fsTools(),
          fsWriteTools(),
          fsPatchTools(),
          // El preset monta las familias que el backend permite (D252); `explore` no monta ninguna.
          ...(fs.features.dirs ? [fsDirTools()] : []),
          ...(fs.features.move ? [fsMoveTools()] : []),
          ...(fs.features.links ? [fsLinkTools()] : []),
          ...(fs.features.bytes ? [fsByteTools()] : []),
        ]
      },
    },
  ]
}

/**
 * Backend de `fs` del despliegue: el inyectado o el local sobre el puerto (D251).
 *
 * Se resuelve en cada árbol: el backend inyectado se comparte entre sesiones y presets —es el mundo
 * de ejecución del host— y el local se construye con los roots del workspace.
 */
function fsBackendOf(options: CapabilitiesCompositionOptions): FsBackend {
  if (options.fsBackend !== undefined) return options.fsBackend
  if (options.fileSystem === undefined) {
    throw new TypeError("composition requires fileSystem or fsBackend")
  }
  return localFileSystemBackend({ roots: [options.workspace], fileSystem: options.fileSystem })
}

/** Sección de rol del preset; el ámbito y la degradación los añade la capacidad. */
function presetPrompt(text: string): Component {
  return {
    inject: ["prompt"],
    provide: [],
    apply: async function* (ctx) {
      yield ctx.prompt.section({ name: "subagent-role", order: PROMPT_ORDERS.RULES, text })
    },
  }
}

export function creatorComposition(
  options: CapabilitiesCompositionOptions & { readonly builder?: BuilderPort },
): SessionCompositionEntry {
  return sessionEntry(options, {
    name: "creator",
    description:
      "Agente de autoría y despliegue: approval, fs, host de extensiones, tools de instalación y builder.",
    authoring: options.builder ?? staticBuilder,
  })
}

/** Lo que distingue una entrada de otra: el nombre, el texto y si monta la autoría (M16.4). */
interface EntryExtra {
  readonly name: "capabilities" | "creator"
  readonly description: string
  /** Builder del plugin de autoría; solo el Creator lo monta (D161). */
  readonly authoring?: BuilderPort
}

/** Cuerpo común de las dos composiciones registradas. */
function sessionEntry(
  options: CapabilitiesCompositionOptions & { readonly builder?: BuilderPort },
  extra: EntryExtra,
): SessionCompositionEntry {
  const workspace = options?.workspace
  if (typeof workspace !== "string" || workspace.length === 0) {
    throw new TypeError(`${extra.name}Composition requires a workspace`)
  }
  if (options.fileSystem === undefined && options.fsBackend === undefined) {
    throw new TypeError(`${extra.name}Composition requires fileSystem or fsBackend`)
  }
  // Instrucciones y skills son los únicos otros consumidores del puerto local (D251): sin puerto y
  // con alguno de los dos activo, la composición no puede aportar lo que declara.
  if (
    options.fileSystem === undefined &&
    (options.instructions !== false || options.skills !== false)
  ) {
    throw new TypeError(
      `${extra.name}Composition requires fileSystem for instructions and skills; disable them or pass a port`,
    )
  }
  const shellCommands = options.shellCommands ?? []
  if (shellCommands.length > 0 && options.pathPort === undefined) {
    throw new TypeError(`${extra.name}Composition requires pathPort to mount shell`)
  }
  const webHosts = options.webHosts ?? []
  // `webHosts` sin `web` sigue montando la capacidad: es el camino anterior y no debe romperse.
  const webMount = options.web === true || webHosts.length > 0
  const webSearchMount = options.webSearch === false
    ? false
    : (webMount || options.webSearch !== undefined)
  const webSearchDeployment = typeof options.webSearch === "object" && options.webSearch !== null
    ? options.webSearch
    : {}
  const envAllowlist = options.envAllowlist ?? []
  if (shellCommands.length > 0 && options.runner === undefined) {
    throw new TypeError(`${extra.name}Composition requires a runner to mount shell`)
  }
  if (envAllowlist.length > 0 && options.environment === undefined) {
    throw new TypeError(`${extra.name}Composition requires an environment for the shell allowlist`)
  }
  if (extra.authoring !== undefined && options.extensionStore === undefined) {
    throw new TypeError(`${extra.name}Composition requires an extension store to deploy`)
  }

  // Las clases de operación que la composición puede producir dependen de lo que el backend fs
  // garantice (D247, D252): un backend de solo lectura no produce `fs.write` ni `fs.delete`.
  const fsFeatures = fsBackendOf(options).features
  const kinds: readonly string[] = Object.freeze([
    ...(fsFeatures.write ? ["fs.write"] : []),
    ...(fsFeatures.write || fsFeatures.move ? ["fs.delete"] : []),
    ...(fsFeatures.write ? ["fs.patch"] : []),
    ...(webMount ? ["web.fetch", "web.mutate"] : []),
    ...(webSearchMount ? ["web.search"] : []),
    ...(shellCommands.length === 0 ? [] : ["shell"]),
    ...(options.extensionStore === undefined ? [] : ["extension.install"]),
    ...(options.kinds ?? []),
  ])
  const mounted = new Set([
    "fs",
    "approval",
    "compaction",
    "meter",
    "instructions",
    "skills",
    ...(webMount ? ["web"] : []),
    ...(webSearchMount ? ["webSearch"] : []),
    ...(shellCommands.length === 0 ? [] : ["shell"]),
    ...(options.extensionStore === undefined ? [] : ["extensions"]),
  ])
  const runner = options.runner

  return {
    name: extra.name,
    description: extra.description,
    kinds,
    options(raw) {
      for (const [capability, settings] of Object.entries(raw)) {
        if (!mounted.has(capability)) {
          throw new TypeError(`this composition does not mount "${capability}"`)
        }
        if (typeof settings !== "object" || settings === null || Array.isArray(settings)) {
          throw new TypeError(`"${capability}" must be an object of options`)
        }
        for (const key of Object.keys(settings)) {
          if (!CAPABILITY_KEYS[capability].includes(key)) {
            throw new TypeError(`"${capability}" does not accept the option "${key}"`)
          }
        }
      }
      const policy = raw.approval?.policy
      // El modo automático es un booleano explícito: un valor que no lo sea cambiaría quién autoriza
      // y no puede leerse por verdad.
      if (raw.approval?.auto !== undefined && typeof raw.approval.auto !== "boolean") {
        throw new TypeError("approval.auto must be a boolean")
      }
      if (
        raw.webSearch?.providerFallback !== undefined &&
        typeof raw.webSearch.providerFallback !== "boolean"
      ) {
        throw new TypeError("webSearch.providerFallback must be a boolean")
      }
      if (policy !== undefined) {
        for (const [kind, verdict] of Object.entries(policyTable(policy))) {
          if (!kinds.includes(kind)) {
            throw new TypeError(
              `approval.policy names "${kind}", which this composition does not produce`,
            )
          }
          if (verdict !== "allow" && verdict !== "ask" && verdict !== "deny") {
            throw new TypeError(`approval.policy.${kind} must be allow, ask or deny`)
          }
          // El perfil no puede subir su propio privilegio de despliegue (D167): permitir
          // `extension.install` sin tarjeta haría que el artefacto se aprobara a sí mismo. Puede
          // endurecerlo con `ask` o `deny`, que es la dirección segura.
          if (kind === "extension.install" && verdict === "allow") {
            throw new TypeError(
              'approval.policy cannot allow "extension.install": every hash is approved by a human',
            )
          }
        }
      }
      return raw
    },
    build(settings) {
      const approval = settings.approval ?? {}
      const fs = settings.fs ?? {}
      // Postura por defecto de `web.search` (D327): `allow` salvo que el perfil declare `ask` o
      // `deny` explícitamente; el resto de las clases omitidas siguen en `ask`.
      const defaultPolicy: Readonly<Record<string, "allow" | "ask" | "deny">> = webSearchMount
        ? { "web.search": "allow" }
        : {}
      const policy = approval.policy === undefined && Object.keys(defaultPolicy).length === 0
        ? undefined
        : policyFromTable(
          approval.policy === undefined ? {} : policyTable(approval.policy),
          kinds,
          defaultPolicy,
        )
      const backend = fsBackendOf(options)
      const nodes: SessionNode[] = [
        sessionNode(
          "approval",
          approvalComponent({
            ...(policy === undefined ? {} : { policy }),
            ...(approval.auto === undefined ? {} : { auto: approval.auto === true }),
            ...(approval.timeoutMs === undefined
              ? {}
              : { timeoutMs: approval.timeoutMs as number }),
            ...(approval.defaultOutcome === undefined ? {} : {
              defaultOutcome: approval.defaultOutcome as Extract<
                ApprovalOutcome,
                "denied" | "cancelled"
              >,
            }),
          }),
        ),
        sessionNode(
          "fs",
          fsProvider({
            backend,
            // El montaje habilita las mutaciones que el backend pueda cumplir; cada familia de tools
            // comprueba además su propia feature (D252). Sin ninguna, `fs` queda en solo lectura.
            writable: backend.writable,
            ...(fs.maxBytes === undefined ? {} : { maxBytes: fs.maxBytes as number }),
            ...(fs.maxEntries === undefined ? {} : { maxEntries: fs.maxEntries as number }),
          }),
        ),
        // La observación es un componente, no una rama de la capacidad (D243): sin ella toda
        // escritura falla cerrada, que es lo que permite probar el borde sin otra composición.
        sessionNode("fs-observation", fsObservationPolicy()),
        sessionNode("fs-tools", fsTools()),
        ...(backend.features.write ? [sessionNode("fs-write-tools", fsWriteTools())] : []),
        ...(backend.features.write ? [sessionNode("fs-patch-tools", fsPatchTools())] : []),
        ...(backend.features.dirs ? [sessionNode("fs-dir-tools", fsDirTools())] : []),
        ...(backend.features.move ? [sessionNode("fs-move-tools", fsMoveTools())] : []),
        ...(backend.features.links ? [sessionNode("fs-link-tools", fsLinkTools())] : []),
        ...(backend.features.bytes ? [sessionNode("fs-byte-tools", fsByteTools())] : []),
      ]
      if (webMount) {
        const web = settings.web ?? {}
        nodes.push(
          sessionNode(
            "web",
            webProvider({
              ...(webHosts.length === 0 ? {} : { hosts: webHosts }),
              ...(web.methods === undefined ? {} : { methods: web.methods as readonly string[] }),
              ...(web.timeoutMs === undefined ? {} : { timeoutMs: web.timeoutMs as number }),
              ...(web.maxBytes === undefined ? {} : { maxBytes: web.maxBytes as number }),
              ...(web.maxBodyBytes === undefined
                ? {}
                : { maxBodyBytes: web.maxBodyBytes as number }),
              ...(web.maxRedirects === undefined
                ? {}
                : { maxRedirects: web.maxRedirects as number }),
            }),
          ),
          sessionNode("web-tools", webTools()),
        )
      }
      if (webSearchMount) {
        const ws = settings.webSearch ?? {}
        nodes.push(
          sessionNode(
            "web-search",
            webSearchProvider({
              ...webSearchDeployment,
              ...(ws.providerFallback === undefined
                ? {}
                : { providerFallback: ws.providerFallback as boolean }),
              ...(ws.timeoutMs === undefined ? {} : { timeoutMs: ws.timeoutMs as number }),
              ...(ws.maxResults === undefined ? {} : { maxResults: ws.maxResults as number }),
              ...(ws.maxSnippetChars === undefined
                ? {}
                : { maxSnippetChars: ws.maxSnippetChars as number }),
              ...(ws.maxSearchesPerTurn === undefined
                ? {}
                : { maxSearchesPerTurn: ws.maxSearchesPerTurn as number }),
              ...(ws.maxResponseBytes === undefined
                ? {}
                : { maxResponseBytes: ws.maxResponseBytes as number }),
            }),
          ),
          sessionNode("web-search-tools", webSearchTools()),
        )
      }
      if (shellCommands.length > 0 && runner !== undefined) {
        const shell = settings.shell ?? {}
        // Validado al construir: sin `pathPort` no se declaran comandos, y el `cwd` de un proceso
        // necesita la política de rutas del host.
        const pathPort = options.pathPort
        if (pathPort === undefined) {
          throw new TypeError(`${extra.name}Composition requires pathPort to mount shell`)
        }
        nodes.push(
          sessionNode(
            "shell",
            shellProvider({
              commands: shellCommands,
              cwdRoots: [workspace],
              runner,
              fileSystem: pathPort,
              ...(shell.timeoutMs === undefined ? {} : { timeoutMs: shell.timeoutMs as number }),
              ...(shell.maxOutputBytes === undefined
                ? {}
                : { maxOutputBytes: shell.maxOutputBytes as number }),
              ...(envAllowlist.length === 0
                ? {}
                : { envAllowlist, environment: options.environment }),
            }),
          ),
          sessionNode("shell-tools", shellTools()),
        )
      }
      if (options.mcp !== undefined) {
        // MCP por sesión (M23): el catálogo es de la sesión y sus tools entran por el registro de
        // siempre, así que la aprobación por llamada y la contención no cambian.
        nodes.push(sessionNode("mcp", mcpSessionComponent(options.mcp)))
      }
      const instructions = settings.instructions ?? {}
      const skills = settings.skills ?? {}
      nodes.push(...defaultNodes({
        ...(options.instructions === false
          ? { instructions: false }
          : { instructions: { ...(options.instructions ?? {}), ...instructions } }),
        ...(options.skills === false
          ? { skills: false }
          : { skills: { ...(options.skills ?? {}), ...skills } }),
        ...(settings.compaction === undefined
          ? {}
          : { compaction: settings.compaction as CompactionOptions }),
        ...(settings.meter === undefined ? {} : { meter: settings.meter as TokenMeterOptions }),
        agent: false,
      }))
      if (options.extensionStore !== undefined) {
        const extensions = settings.extensions ?? {}
        nodes.push(
          sessionNode(
            "extensions",
            extensionHostComponent({
              store: options.extensionStore,
              ...(extensions.maxExtensions === undefined
                ? {}
                : { maxExtensions: extensions.maxExtensions as number }),
            }),
          ),
          // Consultar no concede privilegios: `list_extensions` va también en la composición
          // ordinaria (Q3 del plan de M16). Instalar, retirar y construir son del Creator (M16.4).
          sessionNode("list-extensions", listExtensionsTool()),
          ...(extra.authoring === undefined ? [] : [
            sessionNode("authoring-builds", authoringBuildCacheComponent()),
            sessionNode(
              "install-extension",
              installExtensionTool({ store: options.extensionStore }),
            ),
            sessionNode(
              "remove-extension",
              removeExtensionTool({ store: options.extensionStore }),
            ),
            sessionNode("authoring", authoringTools({ builder: extra.authoring })),
            sessionNode("try-extension", tryExtensionTool()),
          ]),
        )
      }
      nodes.push(sessionNode("agent", agentComponent()))
      return nodes
    },
  }
}

/** Comprueba que la tabla de política es un objeto JSON y la devuelve. */
function policyTable(value: unknown): Readonly<Record<string, unknown>> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new TypeError("approval.policy must be an object")
  }
  return value as Record<string, unknown>
}

/** Traduce la tabla de aprobación del perfil a una política; lo omitido usa `defaults` o `ask`. */
function policyFromTable(
  table: Readonly<Record<string, unknown>>,
  kinds: readonly string[],
  defaults: Readonly<Record<string, "allow" | "ask" | "deny">> = {},
): ApprovalPolicy {
  const verdicts = new Map<string, "allow" | "ask" | "deny">()
  for (const [kind, verdict] of Object.entries(table)) {
    if (!kinds.includes(kind)) {
      throw new TypeError(
        `approval.policy names "${kind}", which this composition does not produce`,
      )
    }
    if (verdict !== "allow" && verdict !== "ask" && verdict !== "deny") {
      throw new TypeError(`approval.policy.${kind} must be allow, ask or deny`)
    }
    verdicts.set(kind, verdict)
  }
  return (context) => verdicts.get(context.kind) ?? defaults[context.kind] ?? "ask"
}
