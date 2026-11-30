/**
 * Smoke opt-in de la superficie de perfil (M19, D182).
 *
 *   deno task smoke:surface
 *
 * Comprueba el camino completo sin navegador ni sesión interactiva: un artefacto del perfil con
 * `mount: "profile"` se monta una vez por proceso en `serve`, registra una ruta en el carrier y la
 * ruta responde por el socket real, con la admisión del modo delante. El artefacto se sirve como
 * `data:` URL para no escribir en el home del usuario; el store es en memoria.
 */
import {
  type ArtifactStore,
  type ArtifactTree,
  artifactTreeHash,
  type ExtensionStore,
  type ExtensionStoreFactory,
  type Llm,
  readArtifactTree,
  type SessionFileSystem,
  staticModels,
} from "@rorqual/harness"
import { compose, defaultModes, type LauncherPorts, type Selection } from "@rorqual/launcher"
import { denoServe } from "@rorqual/platform-deno"

const PROFILE = "dev"
const checks: string[] = []
const check = (label: string, ok: boolean): void => {
  if (!ok) throw new Error(`smoke:surface failed: ${label}`)
  checks.push(label)
}

/** Respuesta de la ruta que registra el artefacto. */
const MODULE =
  "export const component = { inject: ['http'], provide: [], apply: async function* (ctx) { yield ctx.http.register({ method: 'GET', path: '/surface/hello', access: 'principal', handler: () => new Response(JSON.stringify({ ok: true, from: 'artifact' }), { headers: { 'content-type': 'application/json' } }) }) } }\n"

function memoryFileSystem(): SessionFileSystem {
  const files = new Map<string, string>()
  return {
    ensureDirectory: () => Promise.resolve(),
    listFiles: (path) =>
      Promise.resolve(
        [...files.keys()]
          .filter((file) => file.startsWith(`${path}/`))
          .map((file) => file.slice(path.length + 1))
          .filter((name) => !name.includes("/")),
      ),
    listDirectories: () => Promise.resolve([]),
    readTextFile: (path) => Promise.resolve(files.get(path)),
    appendTextFile: (path, content) => {
      files.set(path, (files.get(path) ?? "") + content)
      return Promise.resolve()
    },
    rename: (from, to) => {
      const content = files.get(from)
      if (content === undefined) return Promise.resolve(false)
      files.delete(from)
      files.set(to, content)
      return Promise.resolve(true)
    },
    remove: (path) => Promise.resolve(void files.delete(path)),
  }
}

/** Store de un perfil con el artefacto de superficie ya declarado. */
async function surfaceStore(): Promise<ExtensionStoreFactory> {
  const tree: ArtifactTree = readArtifactTree({
    files: [{ path: "mod.js", content: MODULE }],
  })
  const hash = await artifactTreeHash(tree)
  const url = `data:text/javascript,${encodeURIComponent(MODULE)}`
  const index = JSON.stringify({
    type: "install",
    id: "surface",
    purpose: "Smoke surface",
    hash,
    format: "source",
    link: "inline",
    scope: "profile",
    mount: "profile",
    intent: { inject: ["http"], provide: [] },
    createdAt: new Date().toISOString(),
  })
  const profileStore: ExtensionStore = {
    readIndex: () => Promise.resolve(index),
    appendIndex: () => Promise.resolve(),
    readClosure: () => Promise.resolve(undefined),
    writeClosure: () => Promise.resolve(),
    readDeclaration: () => Promise.resolve(undefined),
    writeDeclaration: () => Promise.resolve(),
    removeAll: () => Promise.resolve(),
  }
  const objects: ArtifactStore = {
    putTree: () => Promise.resolve({ hash, path: "/objects", entryUrl: url }),
    readTree: (requested) => Promise.resolve(requested === hash ? tree : undefined),
    entryUrl: () => url,
    list: () => Promise.resolve([hash]),
    removeTree: () => Promise.resolve(),
  }
  return {
    forProfile: () => profileStore,
    objects,
    profiles: () => Promise.resolve([PROFILE]),
    recordProfileApproval: () => Promise.resolve(),
    writeProfileDescriptor: () => Promise.resolve(),
  }
}

const llm: Llm = {
  complete: () => Promise.resolve({ content: "smoke" }),
}

const selection: Selection = {
  v: 2,
  mode: "serve",
  // Directorio lógico: el filesystem del smoke es en memoria y no toca el disco.
  root: { sessions: "smoke-sessions" },
  options: {
    hostname: "127.0.0.1",
    port: 0,
    anonymous: true,
    "trusted-host": [],
    origins: [],
    "no-sse": true,
  },
  source: { kind: "profile", name: PROFILE, digest: "smoke" },
  composition: "minimal",
}

const ports: LauncherPorts = {
  sessionFileSystem: memoryFileSystem(),
  workspace: Deno.cwd(),
  pathStyle: "posix",
  output: (line) => console.log(line),
  serve: denoServe,
  extensionStore: await surfaceStore(),
}

const models = staticModels(
  [{ ref: { provider: "smoke", model: "smoke" }, llm }],
  { default: { provider: "smoke", model: "smoke" } },
)
const handle = await compose(defaultModes(), selection, ports, { models, tools: [] })
try {
  let address = handle.ctx.http.facts
  for (let attempt = 0; address.port === 0 && attempt < 100; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 10))
    address = handle.ctx.http.facts
  }
  check("serve escucha en loopback con puerto asignado", address.port > 0)
  const base = `http://127.0.0.1:${address.port}`

  const response = await fetch(`${base}/surface/hello`)
  check("la ruta del artefacto responde por el socket real", response.status === 200)
  check(
    "la respuesta viene del artefacto y no del shell",
    (await response.text()).includes('"from":"artifact"'),
  )

  // Una ruta que nadie registró sigue siendo 404 con el sobre del wire: el artefacto añade rutas,
  // no abre la superficie.
  const unknown = await fetch(`${base}/surface/missing`)
  check("una ruta desconocida sigue respondiendo 404", unknown.status === 404)
  check(
    "el 404 usa el sobre del wire",
    (await unknown.text()).includes('"code":"not_found"'),
  )
} finally {
  await handle.stop()
}

console.log(`smoke:surface ok (${checks.length} comprobaciones)`)
for (const label of checks) console.log(`  - ${label}`)
