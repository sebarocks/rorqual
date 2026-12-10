/**
 * Puertos que diferencian los dos hosts de `@rorqual/harness-node` (D313).
 *
 * El paquete publica el arnés de Node en la raíz y el de Bun en `./bun`. Los dos comparten el
 * despliegue, las composiciones y el driver; lo único que cambia es el bundle de puertos del host,
 * que ya vive en `@rorqual/platform-node` y en `@rorqual/platform-bun`. Este módulo los tipa una
 * sola vez para que `root.ts` y `harness.ts` no dupliquen el cableado.
 */
import type {
  CommandRunner,
  CredentialFileSystem,
  HomeMigrationFs,
  LocalFileSystemPort,
  McpStdioPort,
  PathPort,
  PathStyle,
  ServeFn,
  SessionFileSystem,
  StdinPort,
  TerminalPort,
} from "@rorqual/harness"
import {
  nodeCommandRunner,
  nodeCredentialFileSystem,
  nodeEnvironment,
  nodeExtensionStore,
  nodeFileSystem,
  nodeHomeMigrationFs,
  nodeMcpStdio,
  nodePathPort,
  nodePathStyle,
  nodeReadSecret,
  nodeServe,
  nodeSessionFileSystem,
  nodeStdin,
  nodeTerminal,
} from "@rorqual/platform-node"
import {
  bunCommandRunner,
  bunCredentialFileSystem,
  bunEnvironment,
  bunExtensionStore,
  bunFileSystem,
  bunHomeMigrationFs,
  bunMcpStdio,
  bunPathPort,
  bunPathStyle,
  bunReadSecret,
  bunServe,
  bunSessionFileSystem,
  bunStdin,
  bunTerminal,
} from "@rorqual/platform-bun"

/** Los puertos que el arnés consume del host, con el nombre del runtime que lo sirve. */
export interface HostPlatform {
  /** Nombre que el arnés publica; es el mismo que el `bin` usa en sus mensajes. */
  readonly name: "node" | "bun"
  readonly fileSystem: LocalFileSystemPort
  readonly pathStyle: PathStyle
  readonly environment: () => Readonly<Record<string, string>>
  readonly extensionStore: typeof nodeExtensionStore
  readonly sessionFileSystem: SessionFileSystem
  readonly credentialFileSystem: CredentialFileSystem
  readonly homeMigrationFs: HomeMigrationFs
  readonly pathPort: PathPort
  readonly commandRunner: CommandRunner
  readonly mcpStdio: McpStdioPort
  readonly serve: ServeFn
  readonly stdin: StdinPort
  readonly terminal: TerminalPort
  readonly readSecret: (prompt: string) => Promise<string | undefined>
}

/** Puertos del host Node. */
export const nodeHostPlatform: HostPlatform = {
  name: "node",
  fileSystem: nodeFileSystem,
  pathStyle: nodePathStyle,
  environment: nodeEnvironment,
  extensionStore: nodeExtensionStore,
  sessionFileSystem: nodeSessionFileSystem,
  credentialFileSystem: nodeCredentialFileSystem,
  homeMigrationFs: nodeHomeMigrationFs,
  pathPort: nodePathPort,
  commandRunner: nodeCommandRunner,
  mcpStdio: nodeMcpStdio,
  serve: nodeServe,
  stdin: nodeStdin,
  terminal: nodeTerminal,
  readSecret: nodeReadSecret,
}

/** Puertos del host Bun. */
export const bunHostPlatform: HostPlatform = {
  name: "bun",
  fileSystem: bunFileSystem,
  pathStyle: bunPathStyle,
  environment: bunEnvironment,
  extensionStore: bunExtensionStore,
  sessionFileSystem: bunSessionFileSystem,
  credentialFileSystem: bunCredentialFileSystem,
  homeMigrationFs: bunHomeMigrationFs,
  pathPort: bunPathPort,
  commandRunner: bunCommandRunner,
  mcpStdio: bunMcpStdio,
  serve: bunServe,
  stdin: bunStdin,
  terminal: bunTerminal,
  readSecret: bunReadSecret,
}
