/**
 * Pruebas puras del backend Windows MXC (**P37**) ejecutables desde cualquier SO.
 *
 * Cubren:
 * - Validación y normalización de rutas Win32 (rechazo de raíces de volumen, UNC, WSL y relativas).
 * - Citado Win32 (`quoteWin32Argv`) según las reglas de `CommandLineToArgvW`.
 * - Construcción de la petición JSON `1.0.0` (`buildMxcRequest`): `processcontainer`, `ui`,
 *   `fallback.allowDaclMutation: false`, `network`, `captureDenials` y ausencia de `timeout`.
 * - Serialización y parseo del protocolo `mxc-runner` (`formatMxcRunnerArgs`/`parseMxcRunnerArgs`).
 * - Aislamiento del directorio scratch (`resolveMxcScratchBase`/`validateMxcScratchDir`).
 * - Interpretación del probe de host (`wxc-exec.exe --probe`) y del probe funcional.
 * - Extracción determinista de denegaciones de archivo de `captureDenials`.
 * - Orquestación completa de `executeMxcRunner` con un puerto de I/O simulado.
 */
import { assertEquals, assertRejects, assertThrows } from "@std/assert"
import type {
  SandboxBackend,
  SandboxPolicy,
  SandboxRequest,
  SandboxVerdict,
} from "@rorqual/harness"
import {
  buildMxcRequest,
  compareSemverDescending,
  DEFAULT_MXC_EXEC,
  defaultMxcReadOnlyRoots,
  executeMxcRunner,
  extractMxcFileDenials,
  formatMxcDenialLine,
  formatMxcRunnerArgs,
  MXC_BACKEND,
  MXC_CONTRACT_VERSION,
  MXC_DENIAL_PREFIX,
  MXC_DENIAL_SIGNATURES,
  mxcBackend,
  type MxcExecOutput,
  mxcHostProbeCommand,
  type MxcOptions,
  mxcProbeCommand,
  type MxcProbeResult,
  type MxcRunnerCommand,
  type MxcRunnerIo,
  mxcSdkBinaryCandidates,
  normalizeMxcArch,
  parseMxcDenialPointer,
  parseMxcRunnerArgs,
  quoteWin32Argv,
  readMxcHostProbeVerdict,
  readMxcVerdict,
  resolveMxcScratchBase,
  validateMxcScratchDir,
} from "../mod.ts"

const RUNNER: MxcRunnerCommand = {
  command: "C:\\Program Files\\nodejs\\node.exe",
  args: ["C:\\rorqual\\dist\\src\\mxc-runner.js"],
}

const ECHO_WIN: SandboxRequest = {
  command: "cmd.exe",
  args: ["/d", "/c", "echo hi"],
  cwd: "C:\\ws\\proj",
}

const WRITE_POLICY: SandboxPolicy = {
  mode: "workspace-write",
  writableRoots: ["C:\\ws"],
}

const BASE_WIN_ENV: Readonly<Record<string, string>> = {
  SystemRoot: "C:\\Windows",
  LOCALAPPDATA: "C:\\Users\\alice\\AppData\\Local",
  ProgramFiles: "C:\\Program Files",
  "ProgramFiles(x86)": "C:\\Program Files (x86)",
  Path: "C:\\Windows\\System32",
  Temp: "C:\\Users\\alice\\AppData\\Local\\Temp",
  Tmp: "C:\\Users\\alice\\AppData\\Local\\Temp",
}

function verdict(overrides: MxcProbeResult = {}): SandboxVerdict {
  return readMxcVerdict({ code: 0, ...overrides })
}

function backend(
  options: Partial<MxcOptions> & { readonly verdict?: SandboxVerdict } = {},
): SandboxBackend {
  const { verdict: resolved = verdict(), runner = RUNNER, ...rest } = options
  return mxcBackend({ verdict: resolved, runner, ...rest })
}

Deno.test("quoteWin32Argv sigue las reglas de CommandLineToArgvW", () => {
  assertEquals(quoteWin32Argv("cmd.exe", ["/d", "/c", "exit 0"]), 'cmd.exe /d /c "exit 0"')
  assertEquals(quoteWin32Argv("git", ["commit", "-m", ""]), 'git commit -m ""')
  assertEquals(
    quoteWin32Argv("C:\\Program Files\\Git\\bin\\git.exe", ["status"]),
    '"C:\\Program Files\\Git\\bin\\git.exe" status',
  )
  // Barras finales antes de comilla de cierre se duplican.
  assertEquals(
    quoteWin32Argv("tool.exe", ["C:\\Program Files\\"]),
    'tool.exe "C:\\Program Files\\\\"',
  )
  // Barras delante de comillas internas se duplican + escape de comilla.
  assertEquals(
    quoteWin32Argv("tool.exe", ['a\\"b', 'say "hi"']),
    'tool.exe "a\\\\\\"b" "say \\"hi\\""',
  )
  assertThrows(() => quoteWin32Argv("cmd.exe", ["bad\u0000arg"]), TypeError, "NUL")
  assertThrows(() => quoteWin32Argv("", []), TypeError, "non-empty")
})

Deno.test("buildMxcRequest genera política 1.0.0 workspace-write con UI segura, sin DACL y sin timeout", () => {
  const req = buildMxcRequest({
    mode: "workspace-write",
    command: "git",
    args: ["status", "--short"],
    cwd: "c:/ws/proj/",
    writableRoots: ["c:/ws", "C:\\ws\\"],
    readOnlyRoots: ["C:\\Windows", "c:/Windows"],
    tempDir: "C:\\Users\\alice\\AppData\\Local\\Temp\\rorqual-mxc-1\\tmp",
    denialsOutputPath: "C:\\Users\\alice\\AppData\\Local\\Temp\\rorqual-mxc-1\\denials.json",
    env: { SYSTEMROOT: "C:\\Windows", LOCALAPPDATA: "C:\\Users\\alice\\AppData\\Local" },
  })
  assertEquals(req.version, MXC_CONTRACT_VERSION)
  assertEquals(req.containment, "processcontainer")
  assertEquals(req.process, {
    commandLine: "git status --short",
    cwd: "C:\\ws\\proj",
    env: [
      "SYSTEMROOT=C:\\Windows",
      "LOCALAPPDATA=C:\\Users\\alice\\AppData\\Local",
    ],
  })
  // Sin timeout en el JSON: los plazos los gestiona `shell.ts` vía AbortSignal.
  assertEquals("timeout" in req.process, false)
  assertEquals(req.filesystem, {
    readonlyPaths: ["C:\\Windows"],
    readwritePaths: [
      "C:\\ws",
      "C:\\Users\\alice\\AppData\\Local\\Temp\\rorqual-mxc-1\\tmp",
    ],
  })
  assertEquals(req.ui, { disable: false, clipboard: "none", injection: false })
  assertEquals(req.fallback, { allowDaclMutation: false })
  assertEquals(req.telemetry, { enabled: false })
  assertEquals(req.network, {
    egress: { default: "allow" },
    ingress: { default: "allow", hostLoopback: "allow" },
  })
  assertEquals(req.processContainer, {
    capabilities: ["internetClient", "privateNetworkClientServer"],
    captureDenials: {
      mode: "block",
      outputPath: "C:\\Users\\alice\\AppData\\Local\\Temp\\rorqual-mxc-1\\denials.json",
    },
  })
})

Deno.test("buildMxcRequest en read-only deja readwritePaths vacío aunque lleguen raíces o tempDir", () => {
  const req = buildMxcRequest({
    mode: "read-only",
    command: "cmd.exe",
    args: ["/d", "/c", "exit 0"],
    cwd: "C:\\ws",
    writableRoots: ["C:\\ws"],
    tempDir: "C:\\Users\\alice\\AppData\\Local\\Temp\\rorqual-mxc-1\\tmp",
  })
  assertEquals(req.filesystem.readwritePaths, [])
})

Deno.test("buildMxcRequest normaliza prefijo verbatim \\\\?\\C:\\ y rechaza raíces de volumen, UNC y WSL", () => {
  const ok = buildMxcRequest({
    mode: "workspace-write",
    command: "git",
    args: ["status"],
    cwd: "\\\\?\\C:\\repo\\sub",
    writableRoots: ["\\\\?\\c:\\repo"],
  })
  assertEquals(ok.process.cwd, "C:\\repo\\sub")
  assertEquals(ok.filesystem.readwritePaths, ["C:\\repo"])

  for (const badRoot of ["C:\\", "C:/", "\\\\?\\C:\\", "C:\\repo\\.."]) {
    assertThrows(
      () =>
        buildMxcRequest({
          mode: "workspace-write",
          command: "git",
          args: [],
          cwd: "C:\\repo",
          writableRoots: [badRoot],
        }),
      TypeError,
      "volume root",
    )
  }

  for (
    const remote of [
      "\\\\server\\share\\repo",
      "\\\\wsl.localhost\\Ubuntu\\home\\user",
      "\\\\?\\UNC\\server\\share",
      "//server/share",
    ]
  ) {
    assertThrows(
      () =>
        buildMxcRequest({
          mode: "workspace-write",
          command: "git",
          args: [],
          cwd: remote,
          writableRoots: ["C:\\repo"],
        }),
      TypeError,
      "UNC, WSL, or device path",
    )
  }

  for (const relative of ["C:repo", "\\repo", "/posix/path", "repo"]) {
    assertThrows(
      () =>
        buildMxcRequest({
          mode: "workspace-write",
          command: "git",
          args: [],
          cwd: relative,
          writableRoots: ["C:\\repo"],
        }),
      TypeError,
      "absolute local Windows drive path",
    )
  }
})

Deno.test("mxcBackend envuelve workspace-write y read-only hacia mxc-runner, y full es identidad", () => {
  const confined = backend().confine(ECHO_WIN, WRITE_POLICY)
  assertEquals(confined, {
    command: RUNNER.command,
    args: [
      ...RUNNER.args,
      "--exec",
      DEFAULT_MXC_EXEC,
      "--mode",
      "workspace-write",
      "--cwd",
      "C:\\ws\\proj",
      "--contract",
      MXC_CONTRACT_VERSION,
      "--writable",
      "C:\\ws",
      "--",
      "cmd.exe",
      "/d",
      "/c",
      "echo hi",
    ],
  })

  const parsed = parseMxcRunnerArgs(confined.args.slice(RUNNER.args.length))
  assertEquals(parsed, {
    exec: DEFAULT_MXC_EXEC,
    mode: "workspace-write",
    cwd: "C:\\ws\\proj",
    contractVersion: MXC_CONTRACT_VERSION,
    writableRoots: ["C:\\ws"],
    readOnlyRoots: [],
    command: "cmd.exe",
    args: ["/d", "/c", "echo hi"],
  })

  const ro = backend().confine(ECHO_WIN, { mode: "read-only", writableRoots: ["C:\\ws"] })
  assertEquals(ro.args.includes("--writable"), false)
  assertEquals(ro.args.includes("read-only"), true)

  assertEquals(backend().confine(ECHO_WIN, { mode: "full", writableRoots: [] }), {
    command: "cmd.exe",
    args: ["/d", "/c", "echo hi"],
  })
})

Deno.test("mxcBackend reporta enforcement partial, firma canónica y falla cerrado si no disponible", () => {
  const ok = backend()
  assertEquals(ok.name, MXC_BACKEND)
  assertEquals(ok.enforcement("workspace-write"), "partial")
  assertEquals(ok.enforcement("read-only"), "partial")
  assertEquals(ok.enforcement("full"), "none")
  assertEquals([...ok.denialSignatures], [...MXC_DENIAL_SIGNATURES])
  assertEquals(ok.denialSignatures, [MXC_DENIAL_PREFIX])

  const failed = readMxcVerdict({ code: 1, stderr: "wxc-exec: schema 1.0.0 rejected" })
  assertEquals(failed.available, false)
  assertEquals(failed.reason?.includes("schema 1.0.0 rejected"), true)
  const unavailable = mxcBackend({ verdict: failed, runner: RUNNER })
  assertEquals(unavailable.enforcement("workspace-write"), undefined)
  assertEquals(unavailable.enforcement("read-only"), undefined)
  assertEquals(unavailable.enforcement("full"), "none")
  assertThrows(() => unavailable.confine(ECHO_WIN, WRITE_POLICY), Error, "not available")
  // `full` sigue devolviendo la identidad aunque el probe haya fallado.
  assertEquals(unavailable.confine(ECHO_WIN, { mode: "full", writableRoots: [] }), {
    command: "cmd.exe",
    args: ["/d", "/c", "echo hi"],
  })
})

Deno.test("readMxcHostProbeVerdict acepta base-container/appcontainer-bfs y rechaza DACL o host-prep", () => {
  assertEquals(mxcHostProbeCommand(), { command: DEFAULT_MXC_EXEC, args: ["--probe"] })
  assertEquals(mxcHostProbeCommand({ binary: "C:\\tools\\wxc-exec.exe" }), {
    command: "C:\\tools\\wxc-exec.exe",
    args: ["--probe"],
  })

  assertEquals(
    readMxcHostProbeVerdict({
      code: 0,
      stdout: JSON.stringify({
        tier: "base-container",
        needsDaclAugmentation: false,
        warnings: [],
        baseContainerApiPresent: true,
      }),
    }),
    { ok: true, tier: "base-container" },
  )

  const dacl = readMxcHostProbeVerdict({
    code: 0,
    stdout: JSON.stringify({ tier: "appcontainer-dacl", needsDaclAugmentation: true }),
  })
  assertEquals(dacl.ok, false)
  assertEquals(dacl.reason?.includes("DACL"), true)

  const prep = readMxcHostProbeVerdict({
    code: 0,
    stdout: JSON.stringify({
      tier: "appcontainer-bfs",
      needsDaclAugmentation: false,
      warnings: ["Run wxc-host-prep.exe prepare-system-drive as Administrator"],
    }),
  })
  assertEquals(prep.ok, false)
  assertEquals(prep.reason?.includes("wxc-host-prep"), true)

  assertEquals(readMxcHostProbeVerdict({ error: "NotFound: wxc-exec.exe" }).ok, false)
  assertEquals(readMxcHostProbeVerdict({ code: 1, stderr: "unsupported OS" }).ok, false)
})

Deno.test("resolveMxcScratchBase rechaza un temp dentro del workspace y acepta workspaces dentro de %TEMP%", () => {
  // Caso normal: LOCALAPPDATA fuera del workspace.
  assertEquals(
    resolveMxcScratchBase(BASE_WIN_ENV, ["C:\\repo"]),
    "C:\\Users\\alice\\AppData\\Local\\Temp",
  )

  // Caso típico de tests en Windows: workspace creado dentro de %TEMP%, scratch es hermano.
  const base = resolveMxcScratchBase(BASE_WIN_ENV, [
    "C:\\Users\\alice\\AppData\\Local\\Temp\\test-ws",
  ])
  assertEquals(base, "C:\\Users\\alice\\AppData\\Local\\Temp")
  assertEquals(
    validateMxcScratchDir(
      `${base}\\rorqual-mxc-abc`,
      ["C:\\Users\\alice\\AppData\\Local\\Temp\\test-ws"],
    ),
    "C:\\Users\\alice\\AppData\\Local\\Temp\\rorqual-mxc-abc",
  )

  // Caso peligroso: LOCALAPPDATA / TEMP dentro del workspace -> rechazar.
  assertThrows(
    () =>
      resolveMxcScratchBase(
        { LOCALAPPDATA: "C:\\repo\\.local" },
        ["C:\\repo"],
      ),
    Error,
    "inside a workspace root",
  )
  assertThrows(
    () =>
      resolveMxcScratchBase(
        { TEMP: "C:\\repo" },
        ["C:\\repo"],
      ),
    Error,
    "inside a workspace root",
  )
})

Deno.test("defaultMxcReadOnlyRoots deriva raíces de sistema y nunca incluye la raíz de volumen", () => {
  assertEquals(defaultMxcReadOnlyRoots(BASE_WIN_ENV), [
    "C:\\Windows",
    "C:\\Program Files",
    "C:\\Program Files (x86)",
  ])
  assertEquals(
    defaultMxcReadOnlyRoots({ SYSTEMROOT: "C:\\Windows", PROGRAMFILES: "C:\\" }),
    ["C:\\Windows"],
  )
})

Deno.test("parseMxcDenialPointer y extractMxcFileDenials clasifican solo denegaciones de archivo", () => {
  const rawStderr = [
    "Acceso denegado.",
    '{"type":"captureDenials","outputPath":"C:\\\\tmp\\\\denials.42_abcd.json","exitCode":1,"totalDenials":2,"deniedResourcesTruncated":false}',
  ].join("\r\n")
  const pointer = parseMxcDenialPointer(rawStderr)
  assertEquals(pointer.outputPath, "C:\\tmp\\denials.42_abcd.json")
  assertEquals(pointer.totalDenials, 2)
  assertEquals(pointer.cleanStderr, "Acceso denegado.")

  const report = JSON.stringify({
    denials: [
      { resource: "C:\\", resourceType: "file", accessType: "read", pid: 42 },
      {
        resource:
          "C:\\Users\\sebas\\AppData\\Local\\Microsoft\\WindowsApps\\Microsoft.PowerShell_8wekyb3d8bbwe\\",
        resourceType: "file",
        accessType: "write",
        pid: 2348,
      },
      { resource: "C:\\outside\\x.txt", resourceType: "file", accessType: "write", pid: 42 },
      { resource: "HKLM\\Software\\Foo", resourceType: "other", accessType: "read", pid: 42 },
      { resource: "clipboard", resourceType: "ui", accessType: "read", pid: 42 },
    ],
    summary: { exitCode: 1, totalDenials: 5, deniedResourcesTruncated: false },
  })
  const denials = extractMxcFileDenials(report)
  assertEquals(denials, [{ resource: "C:\\outside\\x.txt", accessType: "write" }])
  assertEquals(
    formatMxcDenialLine(denials[0]),
    "[rorqual-mxc: denied] write C:\\outside\\x.txt",
  )
})

Deno.test("executeMxcRunner escribe request.json, emite firma solo en denegación real y limpia el scratch", async () => {
  const makeIo = (options: {
    readonly env?: Readonly<Record<string, string>>
    readonly execResult: (requestJson: string, scratchDir: string) => MxcExecOutput
    readonly extraFiles?: (scratchDir: string) => Readonly<Record<string, string>>
  }) => {
    const files = new Map<string, string>()
    const dirs = new Set<string>()
    const removed: string[] = []
    const stderrParts: string[] = []
    let capturedExec: { command: string; args: readonly string[]; request: string } | undefined

    const io: MxcRunnerIo = {
      env: () => options.env ?? BASE_WIN_ENV,
      randomId: () => "run-123",
      mkdir(path) {
        dirs.add(path)
        return Promise.resolve()
      },
      writeTextFile(path, content) {
        files.set(path, content)
        return Promise.resolve()
      },
      readTextFile(path) {
        return Promise.resolve(files.get(path))
      },
      listFiles(directory) {
        const prefix = `${directory}\\`
        const names: string[] = []
        for (const key of files.keys()) {
          if (key.startsWith(prefix)) {
            const rest = key.slice(prefix.length)
            if (!rest.includes("\\")) names.push(rest)
          }
        }
        return Promise.resolve(names)
      },
      removeTree(path) {
        removed.push(path)
        for (const key of [...files.keys()]) {
          if (key === path || key.startsWith(`${path}\\`)) files.delete(key)
        }
        return Promise.resolve()
      },
      exec(command, args) {
        const requestPath = args[0]
        const request = files.get(requestPath) ?? ""
        const scratchDir = requestPath.replace(/\\request\.json$/, "")
        capturedExec = { command, args, request }
        for (const [k, v] of Object.entries(options.extraFiles?.(scratchDir) ?? {})) {
          files.set(k, v)
        }
        return Promise.resolve(options.execResult(request, scratchDir))
      },
      writeStderr(text) {
        stderrParts.push(text)
      },
    }
    return {
      io,
      removed,
      stderr: () => stderrParts.join(""),
      captured: () => capturedExec,
    }
  }

  const argv = formatMxcRunnerArgs({
    exec: "C:\\tools\\wxc-exec.exe",
    mode: "workspace-write",
    cwd: "C:\\ws",
    contractVersion: "1.0.0",
    writableRoots: ["C:\\ws"],
    readOnlyRoots: [],
    command: "cmd.exe",
    args: ["/d", "/c", "echo malo> ..\\outside\\x.txt"],
  })

  // 1. Denegación real con archivo denials.<run-id>.json referenciado por puntero en stderr.
  const deniedHarness = makeIo({
    extraFiles: (scratchDir) => ({
      [`${scratchDir}\\denials.42_abcd.json`]: JSON.stringify({
        denials: [{ resource: "C:\\outside\\x.txt", resourceType: "file", accessType: "write" }],
        summary: { exitCode: 1, totalDenials: 1, deniedResourcesTruncated: false },
      }),
    }),
    execResult: (_req, scratchDir) => ({
      code: 1,
      stderr: `Acceso denegado.\n${
        JSON.stringify({
          type: "captureDenials",
          outputPath: `${scratchDir}\\denials.42_abcd.json`,
          exitCode: 1,
          totalDenials: 1,
        })
      }\n`,
    }),
  })
  const deniedCode = await executeMxcRunner(argv, deniedHarness.io)
  assertEquals(deniedCode, 1)
  const writtenRequest = JSON.parse(deniedHarness.captured()!.request)
  assertEquals(writtenRequest.version, "1.0.0")
  assertEquals(writtenRequest.containment, "processcontainer")
  assertEquals(writtenRequest.fallback.allowDaclMutation, false)
  assertEquals(
    writtenRequest.process.env.includes(
      "TEMP=C:\\Users\\alice\\AppData\\Local\\Temp\\rorqual-mxc-run-123\\tmp",
    ),
    true,
  )
  assertEquals(
    deniedHarness.stderr().includes("[rorqual-mxc: denied] write C:\\outside\\x.txt"),
    true,
  )
  // La línea JSON interna de captureDenials se filtra del stderr.
  assertEquals(deniedHarness.stderr().includes('"captureDenials"'), false)
  // El scratch siempre se limpia al salir.
  assertEquals(deniedHarness.removed, [
    "C:\\Users\\alice\\AppData\\Local\\Temp\\rorqual-mxc-run-123",
  ])

  // 2. Código != 0 con solo lecturas incidentales (`read C:\`) o aperturas de directorio AppX
  //    con barra final (`...\WindowsApps\...\`) no se clasifica como denegación del sandbox.
  const normalFail = makeIo({
    extraFiles: (scratchDir) => ({
      [`${scratchDir}\\denials.json`]: JSON.stringify({
        denials: [
          { resource: "C:\\", resourceType: "file", accessType: "read", pid: 10008 },
          {
            resource:
              "C:\\Users\\sebas\\AppData\\Local\\Microsoft\\WindowsApps\\Microsoft.PowerShell_8wekyb3d8bbwe\\",
            resourceType: "file",
            accessType: "write",
            pid: 2348,
          },
        ],
        summary: { exitCode: 7, totalDenials: 2 },
      }),
    }),
    execResult: () => ({ code: 7, stderr: "command failed\n" }),
  })
  assertEquals(await executeMxcRunner(argv, normalFail.io), 7)
  assertEquals(normalFail.stderr().includes(MXC_DENIAL_PREFIX), false)
  assertEquals(normalFail.removed.length, 1)

  // 3. Código 0: nunca emite firma aunque existieran entradas previas.
  const okRun = makeIo({
    extraFiles: (scratchDir) => ({
      [`${scratchDir}\\denials.json`]: JSON.stringify({
        denials: [{ resource: "C:\\noise", resourceType: "file", accessType: "read" }],
      }),
    }),
    execResult: () => ({ code: 0, stderr: "" }),
  })
  assertEquals(await executeMxcRunner(argv, okRun.io), 0)
  assertEquals(okRun.stderr(), "")

  // 4. Sin SYSTEMROOT o LOCALAPPDATA falla cerrado con código 1 antes de lanzar nada.
  const missingEnv = makeIo({
    env: { PATH: "C:\\Windows\\System32" },
    execResult: () => ({ code: 0, stderr: "" }),
  })
  assertEquals(await executeMxcRunner(argv, missingEnv.io), 1)
  assertEquals(missingEnv.stderr().includes("SYSTEMROOT"), true)
  assertEquals(missingEnv.captured(), undefined)

  // 5. TEMP dentro del workspace rechaza arrancar.
  const badTemp = makeIo({
    env: { SYSTEMROOT: "C:\\Windows", LOCALAPPDATA: "C:\\ws\\.local" },
    execResult: () => ({ code: 0, stderr: "" }),
  })
  await assertRejects(
    () => executeMxcRunner(argv, badTemp.io),
    Error,
    "inside a workspace root",
  )
})

Deno.test("mxcProbeCommand construye el probe read-only sobre cmd.exe", () => {
  const probe = mxcProbeCommand({
    runner: RUNNER,
    binary: "C:\\tools\\wxc-exec.exe",
    contractVersion: "1.1.0-alpha",
    probeCwd: "C:\\ws",
  })
  assertEquals(probe.command, RUNNER.command)
  const parsed = parseMxcRunnerArgs(probe.args.slice(RUNNER.args.length))
  assertEquals(parsed, {
    exec: "C:\\tools\\wxc-exec.exe",
    mode: "read-only",
    cwd: "C:\\ws",
    contractVersion: "1.1.0-alpha",
    writableRoots: [],
    readOnlyRoots: [],
    command: "cmd.exe",
    args: ["/d", "/c", "exit 0"],
  })
})

Deno.test("normalizeMxcArch, mxcSdkBinaryCandidates y compareSemverDescending resuelven el layout de @microsoft/mxc-sdk", () => {
  assertEquals(normalizeMxcArch("x86_64"), "x64")
  assertEquals(normalizeMxcArch("x64"), "x64")
  assertEquals(normalizeMxcArch("aarch64"), "arm64")
  assertEquals(normalizeMxcArch("arm64"), "arm64")

  assertEquals(
    mxcSdkBinaryCandidates("C:\\app\\node_modules\\@microsoft\\mxc-sdk", "x86_64"),
    [
      "C:\\app\\node_modules\\@microsoft\\mxc-sdk\\bin\\x64\\wxc-exec.exe",
      "C:\\app\\node_modules\\@microsoft\\mxc-sdk\\bin\\win32-x64\\wxc-exec.exe",
      "C:\\app\\node_modules\\@microsoft\\mxc-sdk\\bin\\wxc-exec.exe",
    ],
  )
  assertEquals(
    mxcSdkBinaryCandidates("/cache/@microsoft/mxc-sdk/1.2.0/", "aarch64"),
    [
      "/cache/@microsoft/mxc-sdk/1.2.0/bin/arm64/wxc-exec.exe",
      "/cache/@microsoft/mxc-sdk/1.2.0/bin/win32-arm64/wxc-exec.exe",
      "/cache/@microsoft/mxc-sdk/1.2.0/bin/wxc-exec.exe",
    ],
  )

  const sorted = ["1.0.0", "1.2.0-alpha.1", "1.10.0", "1.2.0"].sort(compareSemverDescending)
  assertEquals(sorted, ["1.10.0", "1.2.0", "1.2.0-alpha.1", "1.0.0"])
})
