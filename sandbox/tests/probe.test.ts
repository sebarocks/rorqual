/**
 * Pruebas del probe funcional (E16.3) con un runner falso.
 *
 * Fijan el protocolo que comparten los tres hosts: el perfil se aplica de verdad, el endurecimiento
 * con `--disable-userns` se activa solo si su propio probe pasa, el plazo corta un `bwrap` colgado y
 * las plataformas sin backend devuelven un veredicto cerrado con motivo en vez de ejecutar nada.
 */
import { assertEquals, assertRejects } from "@std/assert"
import type { CommandRunner, CommandRunOutput, CommandRunSpec } from "@rorqual/harness"
import { probeSandbox } from "../mod.ts"

const encoder = new TextEncoder()

/** Runner falso: registra cada probe y guioniza la salida según su `argv`. */
class FakeRunner implements CommandRunner {
  readonly specs: CommandRunSpec[] = []
  readonly #behaviour: (spec: CommandRunSpec) => Promise<CommandRunOutput> | CommandRunOutput

  constructor(
    behaviour: (spec: CommandRunSpec) => Promise<CommandRunOutput> | CommandRunOutput = () => ok(),
  ) {
    this.#behaviour = behaviour
  }

  run(spec: CommandRunSpec): Promise<CommandRunOutput> {
    this.specs.push(spec)
    return Promise.resolve(this.#behaviour(spec))
  }
}

/** Salida de un probe que pasa. */
function ok(): CommandRunOutput {
  return { code: 0, stdout: new Uint8Array(), stderr: new Uint8Array() }
}

/** Salida de un probe que falla con `stderr`. */
function fail(stderr: string, code = 1): CommandRunOutput {
  return { code, stdout: new Uint8Array(), stderr: encoder.encode(stderr) }
}

/** ¿El probe pidió el endurecimiento? */
function hardened(spec: CommandRunSpec): boolean {
  return spec.args.includes("--disable-userns")
}

const LINUX = { platform: "linux", cwd: "/ws" } as const

Deno.test("linux con bwrap disponible devuelve el backend y prueba el endurecimiento", async () => {
  const runner = new FakeRunner()
  const setup = await probeSandbox({ runner, ...LINUX })
  assertEquals(setup.verdict.available, true)
  assertEquals(setup.verdict.backend, "bwrap")
  assertEquals(setup.backend?.name, "bwrap")
  assertEquals(setup.backend?.enforcement("workspace-write"), "full")
  // Dos probes: el base y el endurecido, en ese orden y con el `cwd` del host.
  assertEquals(runner.specs.length, 2)
  assertEquals(hardened(runner.specs[0]), false)
  assertEquals(hardened(runner.specs[1]), true)
  assertEquals(runner.specs[0].cwd, "/ws")
  assertEquals(runner.specs[0].env, {})
  // Si el endurecido pasa, el backend lo lleva en su propio `argv`.
  assertEquals(
    setup.backend?.probeCommand().args.includes("--disable-userns"),
    true,
  )
})

Deno.test("si el endurecimiento falla, el sandbox base sigue siendo válido", async () => {
  const runner = new FakeRunner((spec) =>
    hardened(spec) ? fail("bwrap: unrecognized option '--disable-userns'") : ok()
  )
  const setup = await probeSandbox({ runner, ...LINUX })
  assertEquals(setup.verdict.available, true)
  assertEquals(setup.backend?.enforcement("workspace-write"), "full")
  // El backend se queda con el perfil que sí se probó.
  assertEquals(setup.backend?.probeCommand().args.includes("--disable-userns"), false)
})

Deno.test("sin namespaces de usuario el veredicto es cerrado y lleva la acción", async () => {
  const runner = new FakeRunner(() => fail("bwrap: setting up uid map: Permission denied\n"))
  const setup = await probeSandbox({ runner, ...LINUX })
  assertEquals(setup.verdict.available, false)
  assertEquals(setup.backend, undefined)
  assertEquals(setup.verdict.reason?.includes("setting up uid map"), true)
  // El texto de bwrap dice qué falló; el veredicto dice qué hacer.
  assertEquals(setup.verdict.reason?.includes("Install bubblewrap"), true)
  assertEquals(setup.verdict.reason?.includes("RORQUAL_BWRAP"), true)
  // Sin el probe base no se intenta el endurecido.
  assertEquals(runner.specs.length, 1)
})

Deno.test("un probe que no llega a arrancar también se cierra con motivo", async () => {
  const runner = new FakeRunner(() => {
    throw new Error("Failed to spawn 'bwrap': No such file or directory")
  })
  const setup = await probeSandbox({ runner, ...LINUX })
  assertEquals(setup.verdict.available, false)
  assertEquals(setup.backend, undefined)
  assertEquals(setup.verdict.reason?.includes("No such file or directory"), true)
  assertEquals(setup.verdict.reason?.includes("Install bubblewrap"), true)
})

Deno.test("un probe colgado se corta por plazo", async () => {
  const runner: CommandRunner = {
    run(spec: CommandRunSpec): Promise<CommandRunOutput> {
      return new Promise((_resolve, reject) => {
        spec.signal.addEventListener(
          "abort",
          () => reject(new Error("aborted")),
          { once: true },
        )
      })
    },
  }
  const setup = await probeSandbox({ runner, ...LINUX, timeoutMs: 10 })
  assertEquals(setup.verdict.available, false)
  assertEquals(setup.verdict.reason?.includes("timed out after 10 ms"), true)
})

Deno.test("macOS no ejecuta nada y dice el motivo", async () => {
  const runner = new FakeRunner()
  const setup = await probeSandbox({ runner, platform: "darwin", cwd: "/ws" })
  assertEquals(setup.verdict.available, false)
  assertEquals(setup.backend, undefined)
  assertEquals(setup.verdict.backend, "none")
  assertEquals(runner.specs.length, 0)
  assertEquals(setup.verdict.reason?.includes("Seatbelt"), true)
})

const MXC_RUNNER = {
  command: "C:\\Program Files\\nodejs\\node.exe",
  args: ["C:\\rorqual\\dist\\src\\mxc-runner.js"],
} as const

const WIN_ENV = {
  SYSTEMROOT: "C:\\Windows",
  LOCALAPPDATA: "C:\\Users\\alice\\AppData\\Local",
} as const

Deno.test("Windows sin mxcRunner falla cerrado sin ejecutar nada", async () => {
  for (const platform of ["win32", "windows"]) {
    const runner = new FakeRunner()
    const setup = await probeSandbox({ runner, platform, cwd: "C:\\ws" })
    assertEquals(setup.verdict.available, false)
    assertEquals(setup.backend, undefined)
    assertEquals(setup.verdict.backend, "mxc")
    assertEquals(runner.specs.length, 0)
    assertEquals(setup.verdict.reason?.includes("mxc-runner"), true)
  }
})

Deno.test("Windows con MXC disponible corre probe en dos pasos y devuelve backend partial", async () => {
  const runner = new FakeRunner((spec) => {
    if (spec.args.includes("--probe")) {
      return {
        code: 0,
        stdout: encoder.encode(JSON.stringify({
          tier: "base-container",
          needsDaclAugmentation: false,
          warnings: [],
        })),
        stderr: new Uint8Array(),
      }
    }
    return ok()
  })
  const setup = await probeSandbox({
    runner,
    platform: "win32",
    cwd: "C:\\ws",
    mxcExec: "C:\\tools\\wxc-exec.exe",
    mxcContract: "1.0.0",
    mxcRunner: MXC_RUNNER,
    env: WIN_ENV,
  })
  assertEquals(setup.verdict.available, true)
  assertEquals(setup.verdict.backend, "mxc")
  assertEquals(setup.backend?.name, "mxc")
  assertEquals(setup.backend?.enforcement("workspace-write"), "partial")
  assertEquals(setup.backend?.enforcement("read-only"), "partial")
  assertEquals(setup.backend?.enforcement("full"), "none")
  // Dos pasos: 1) wxc-exec --probe, 2) mxc-runner read-only con cmd.exe.
  assertEquals(runner.specs.length, 2)
  assertEquals(runner.specs[0].command, "C:\\tools\\wxc-exec.exe")
  assertEquals(runner.specs[0].args, ["--probe"])
  assertEquals(runner.specs[0].env, WIN_ENV)
  assertEquals(runner.specs[1].command, MXC_RUNNER.command)
  assertEquals(runner.specs[1].args.includes("--mode"), true)
  assertEquals(runner.specs[1].args.includes("read-only"), true)
  assertEquals(runner.specs[1].args.includes("cmd.exe"), true)
})

Deno.test("Windows rechaza DACL fallback y wxc-host-prep en el paso 1 sin lanzar paso 2", async () => {
  const daclRunner = new FakeRunner(() => ({
    code: 0,
    stdout: encoder.encode(JSON.stringify({
      tier: "appcontainer-dacl",
      needsDaclAugmentation: true,
    })),
    stderr: new Uint8Array(),
  }))
  const dacl = await probeSandbox({
    runner: daclRunner,
    platform: "win32",
    cwd: "C:\\ws",
    mxcRunner: MXC_RUNNER,
    env: WIN_ENV,
  })
  assertEquals(dacl.verdict.available, false)
  assertEquals(dacl.backend, undefined)
  assertEquals(dacl.verdict.reason?.includes("DACL"), true)
  assertEquals(dacl.verdict.reason?.includes("RORQUAL_MXC_EXEC"), true)
  assertEquals(daclRunner.specs.length, 1)

  const missingExec = new FakeRunner(() => {
    throw new Error("NotFound: wxc-exec.exe")
  })
  const missing = await probeSandbox({
    runner: missingExec,
    platform: "windows",
    cwd: "C:\\ws",
    mxcRunner: MXC_RUNNER,
  })
  assertEquals(missing.verdict.available, false)
  assertEquals(missing.verdict.reason?.includes("wxc-exec.exe"), true)
  assertEquals(missingExec.specs.length, 1)
})

Deno.test("Windows falla cerrado si el paso 2 falla o si el cwd es UNC/WSL", async () => {
  const step2Fail = new FakeRunner((spec) =>
    spec.args.includes("--probe")
      ? {
        code: 0,
        stdout: encoder.encode('{"tier":"base-container","needsDaclAugmentation":false}'),
        stderr: new Uint8Array(),
      }
      : fail("unsupported schema version 1.0.0")
  )
  const failed = await probeSandbox({
    runner: step2Fail,
    platform: "win32",
    cwd: "C:\\ws",
    mxcRunner: MXC_RUNNER,
    env: WIN_ENV,
  })
  assertEquals(failed.verdict.available, false)
  assertEquals(failed.backend, undefined)
  assertEquals(failed.verdict.reason?.includes("unsupported schema version 1.0.0"), true)
  assertEquals(step2Fail.specs.length, 2)

  const uncRunner = new FakeRunner()
  const unc = await probeSandbox({
    runner: uncRunner,
    platform: "win32",
    cwd: "\\\\wsl.localhost\\Ubuntu\\home\\user",
    mxcRunner: MXC_RUNNER,
  })
  assertEquals(unc.verdict.available, false)
  assertEquals(unc.verdict.reason?.includes("UNC, WSL, or device path"), true)
  assertEquals(uncRunner.specs.length, 0)
})

Deno.test("el binario personalizado viaja al probe y al backend", async () => {
  const runner = new FakeRunner()
  const setup = await probeSandbox({
    runner,
    ...LINUX,
    binary: "/opt/bubblewrap/bin/bwrap",
  })
  assertEquals(runner.specs[0].command, "/opt/bubblewrap/bin/bwrap")
  assertEquals(setup.backend?.probeCommand().command, "/opt/bubblewrap/bin/bwrap")
  assertEquals(
    setup.backend?.confine({ command: "/bin/echo", args: [], cwd: "/ws" }, {
      mode: "workspace-write",
      writableRoots: ["/ws"],
    }).command,
    "/opt/bubblewrap/bin/bwrap",
  )
})

Deno.test("el plazo tiene que ser positivo", async () => {
  for (const timeoutMs of [0, -1, 1.5]) {
    await assertRejects(
      () => probeSandbox({ runner: new FakeRunner(), ...LINUX, timeoutMs }),
      TypeError,
      "positive integer",
    )
  }
})

Deno.test("el probe decodifica el stderr como UTF-8", async () => {
  const runner = new FakeRunner(() => fail("bwrap: Can't mount /café: Permission denied\n"))
  const setup = await probeSandbox({ runner, ...LINUX })
  // El motivo es texto del sistema, no bytes crudos.
  assertEquals(setup.verdict.reason?.includes("café"), true)
})
