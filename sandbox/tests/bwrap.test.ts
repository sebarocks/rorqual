/**
 * Pruebas del backend `bwrap` (E16.2) con un runner falso: aquí se prueba el `argv`, no el kernel.
 *
 * Fijan la forma del perfil por modo —`/` en solo lectura, binds por raíz, `cwd` como un argumento,
 * `--disable-userns` opcional, sin red—, el fallo cerrado del veredicto y la validación de las rutas
 * que llegan de la política. El e2e real es `smoke:containment`.
 */
import { assertEquals, assertThrows } from "@std/assert"
import type {
  SandboxBackend,
  SandboxPolicy,
  SandboxRequest,
  SandboxVerdict,
} from "@rorqual/harness"
import {
  BWRAP_BACKEND,
  BWRAP_DENIAL_SIGNATURES,
  bwrapBackend,
  type BwrapOptions,
  bwrapProbeCommand,
  type BwrapProbeResult,
  readBwrapVerdict,
} from "../mod.ts"

/** Argumentos comunes a todos los perfiles. */
const BASE_ARGS = [
  "--unshare-user",
  "--unshare-pid",
  "--die-with-parent",
  "--new-session",
  "--ro-bind",
  "/",
  "/",
  "--dev",
  "/dev",
  "--proc",
  "/proc",
  "--setenv",
  "LC_ALL",
  "C.UTF-8",
]

const ECHO: SandboxRequest = { command: "/bin/echo", args: ["hi"], cwd: "/ws/proj" }

const WRITE_POLICY: SandboxPolicy = { mode: "workspace-write", writableRoots: ["/ws"] }

/** Veredicto disponible por defecto; `overrides` permite guionizar el probe. */
function verdict(overrides: BwrapProbeResult = {}): SandboxVerdict {
  return readBwrapVerdict({ code: 0, ...overrides })
}

/** Backend con el veredicto dado (disponible si no se dice otra cosa). */
function backend(
  options: BwrapOptions & { readonly verdict?: SandboxVerdict } = {},
): SandboxBackend {
  const { verdict: resolved = verdict(), ...rest } = options
  return bwrapBackend({ verdict: resolved, ...rest })
}

Deno.test("el perfil workspace-write envuelve con / en solo lectura y las raíces escribibles", () => {
  assertEquals(backend().confine(ECHO, WRITE_POLICY), {
    command: "bwrap",
    args: [
      ...BASE_ARGS,
      "--tmpfs",
      "/tmp",
      "--bind",
      "/ws",
      "/ws",
      "--chdir",
      "/ws/proj",
      "--cap-drop",
      "ALL",
      "--",
      "/bin/echo",
      "hi",
    ],
  })
})

Deno.test("el perfil workspace-write no toca la red", () => {
  const { args } = backend().confine(ECHO, WRITE_POLICY)
  assertEquals(args.includes("--unshare-net"), false)
})

Deno.test("el perfil read-only no monta temporales ni raíces escribibles", () => {
  assertEquals(backend().confine(ECHO, { mode: "read-only", writableRoots: [] }), {
    command: "bwrap",
    args: [
      ...BASE_ARGS,
      "--chdir",
      "/ws/proj",
      "--cap-drop",
      "ALL",
      "--",
      "/bin/echo",
      "hi",
    ],
  })
  // Aunque la política traiga raíces, en `read-only` no se montan: el modo no escribe.
  const readOnly = backend().confine(ECHO, { mode: "read-only", writableRoots: ["/ws"] }) as {
    readonly args: readonly string[]
  }
  assertEquals(readOnly.args.includes("--bind"), false)
  assertEquals(readOnly.args.includes("--tmpfs"), false)
})

Deno.test("full devuelve el argv sin envolver", () => {
  assertEquals(backend().confine(ECHO, { mode: "full", writableRoots: [] }), {
    command: "/bin/echo",
    args: ["hi"],
  })
})

Deno.test("varias raíces se bindean en orden de declaración y sin duplicados", () => {
  const { args } = backend().confine(ECHO, {
    mode: "workspace-write",
    writableRoots: ["/b", "/a", "/b"],
  })
  const start = args.indexOf("--bind")
  assertEquals(start > 0, true)
  assertEquals(args.slice(start, start + 8), [
    "--bind",
    "/b",
    "/b",
    "--bind",
    "/a",
    "/a",
    "--chdir",
    "/ws/proj",
  ])
})

Deno.test("un cwd con espacios viaja como un solo argumento", () => {
  const { args } = backend().confine(
    { command: "/bin/echo", args: ["un argumento"], cwd: "/ws/with space" },
    { mode: "workspace-write", writableRoots: ["/ws/with space"] },
  )
  const chdir = args.indexOf("--chdir")
  assertEquals(chdir > 0, true)
  assertEquals(args.slice(chdir), [
    "--chdir",
    "/ws/with space",
    "--cap-drop",
    "ALL",
    "--",
    "/bin/echo",
    "un argumento",
  ])
})

Deno.test("--disable-userns se añade justo después de --unshare-user", () => {
  const probe = bwrapProbeCommand({ disableUserns: true })
  assertEquals(probe.args.slice(0, 3), ["--unshare-user", "--disable-userns", "--unshare-pid"])
  const { args } = backend({ disableUserns: true }).confine(ECHO, WRITE_POLICY) as {
    readonly args: readonly string[]
  }
  assertEquals(args.slice(0, 3), ["--unshare-user", "--disable-userns", "--unshare-pid"])
})

Deno.test("el binario es configurable y el probe usa el mismo", () => {
  const custom = backend({ binary: "/opt/bwrap/bin/bwrap" })
  assertEquals(custom.confine(ECHO, WRITE_POLICY).command, "/opt/bwrap/bin/bwrap")
  assertEquals(custom.probeCommand().command, "/opt/bwrap/bin/bwrap")
  assertEquals(bwrapProbeCommand({ binary: "/opt/bwrap" }).command, "/opt/bwrap")
})

Deno.test("el probe aplica el perfil read-only a sh y no monta raíces", () => {
  assertEquals(bwrapProbeCommand(), {
    command: "bwrap",
    args: [
      ...BASE_ARGS,
      "--cap-drop",
      "ALL",
      "--",
      "/bin/sh",
      "-c",
      "exit 0",
    ],
  })
  const { args } = bwrapProbeCommand()
  assertEquals(args.includes("--bind"), false)
  assertEquals(args.includes("--tmpfs"), false)
})

Deno.test("sin namespaces de usuario el probe no habilita ningún modo", () => {
  const failed = readBwrapVerdict({
    code: 1,
    stderr: "bwrap: setting up uid map: Permission denied\n",
  })
  assertEquals(failed.available, false)
  assertEquals(failed.backend, BWRAP_BACKEND)
  assertEquals(failed.reason?.includes("setting up uid map"), true)
  const unavailable = bwrapBackend({ verdict: failed })
  assertEquals(unavailable.enforcement("read-only"), undefined)
  assertEquals(unavailable.enforcement("workspace-write"), undefined)
  assertEquals(unavailable.enforcement("full"), "none")
  // Sin veredicto disponible el backend no envuelve: devolver el `argv` sin sandbox sería la
  // degradación silenciosa que D234 prohíbe.
  assertThrows(
    () => unavailable.confine(ECHO, WRITE_POLICY),
    Error,
    "not available",
  )
})

Deno.test("un probe que no llegó a ejecutarse también produce un veredicto cerrado", () => {
  const failed = readBwrapVerdict({ error: "NotFound: bwrap" })
  assertEquals(failed.available, false)
  assertEquals(failed.reason?.includes("NotFound"), true)
  assertEquals(readBwrapVerdict({ code: 2 }).reason?.includes("exit 2"), true)
})

Deno.test("readBwrapVerdict valida el resultado del host", () => {
  assertThrows(() => readBwrapVerdict({}), TypeError, "exit code or an error")
  assertThrows(() => readBwrapVerdict({ code: 1.5 }), TypeError, "integer")
  assertThrows(() => readBwrapVerdict({ code: 1, stderr: 7 }), TypeError, "stderr")
  assertThrows(() => readBwrapVerdict({ error: "" }), TypeError, "non-empty")
  assertThrows(() => readBwrapVerdict(null), TypeError, "object")
})

Deno.test("enforcement refleja el veredicto y full siempre es none", () => {
  const available = backend()
  assertEquals(available.enforcement("read-only"), "full")
  assertEquals(available.enforcement("workspace-write"), "full")
  assertEquals(available.enforcement("full"), "none")
  assertEquals(available.name, BWRAP_BACKEND)
  assertEquals([...available.denialSignatures], [...BWRAP_DENIAL_SIGNATURES])
  assertEquals(available.denialSignatures, ["Read-only file system"])
})

Deno.test("bwrapBackend exige un veredicto de bwrap", () => {
  const foreign = { ...verdict(), backend: "seatbelt" }
  assertThrows(() => bwrapBackend({ verdict: foreign }), TypeError, "bwrap")
})

Deno.test("workspace-write rechaza una raíz / y una lista vacía", () => {
  assertThrows(
    () => backend().confine(ECHO, { mode: "workspace-write", writableRoots: ["/"] }),
    TypeError,
    'writable root of "/"',
  )
  assertThrows(
    () => backend().confine(ECHO, { mode: "workspace-write", writableRoots: [] }),
    TypeError,
    "at least one writable root",
  )
})

Deno.test("una ruta relativa o con NUL se rechaza antes de llegar al runner", () => {
  assertThrows(
    () => backend().confine({ ...ECHO, cwd: "ws" }, WRITE_POLICY),
    TypeError,
    "must be absolute",
  )
  assertThrows(
    () => backend().confine(ECHO, { mode: "workspace-write", writableRoots: ["ws"] }),
    TypeError,
    "must be absolute",
  )
  assertThrows(
    () => backend().confine(ECHO, { mode: "workspace-write", writableRoots: ["/ws\u0000"] }),
    TypeError,
    "NUL",
  )
})
