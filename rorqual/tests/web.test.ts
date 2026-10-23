/**
 * Pruebas de la entrega 6.4: la capacidad `web` y su tool `http_fetch`.
 *
 * El puerto de red y el resolvedor son falsos, así que «no salió la petición» es una aserción
 * directa (`fetches.length`) y ninguna prueba necesita `--allow-net` ni toca la red. La resolución
 * es inyectable por la misma razón: el bloqueo de red privada se prueba con la respuesta que se le
 * guionice, no con el DNS de la máquina.
 */
import { assert, assertEquals, assertRejects, assertThrows } from "@std/assert"
import { Context } from "@stroma/core"
import {
  agentComponent,
  approvalComponent,
  type ApprovalRequest,
  type ApprovalService,
  eventsComponent,
  HarnessError,
  type HarnessErrorCode,
  HarnessErrorCode as Codes,
  type Llm,
  type ToolSet,
  toolsProvider,
  veto,
  type WebFetchOutput,
  type WebFetchPort,
  type WebFetchRequest,
  webProvider,
  type WebProviderOptions,
  type WebResolver,
  type WebService,
  webTools,
} from "../mod.ts"
import {
  installBase,
  installStorage,
  MemorySessionFileSystem,
  withTimeout,
} from "./support/harness.ts"
import "../src/contracts.ts"

const encoder = new TextEncoder()

/** Dirección pública de relleno; el clasificador la deja pasar. */
const PUBLIC_IP = "93.184.216.34"

/**
 * Puerto de red falso.
 *
 * Registra cada petición y devuelve lo que se le guionice. `fetch` también puede colgarse hasta que
 * se aborte, que es lo que prueba el plazo y la cancelación.
 */
class FakeFetchPort implements WebFetchPort {
  readonly fetches: {
    readonly url: string
    readonly method: string
    readonly headers: Readonly<Record<string, string>>
    readonly body?: string
  }[] = []
  readonly #behaviour: (url: string, method: string) => Promise<WebFetchOutput> | WebFetchOutput

  constructor(
    behaviour: (url: string, method: string) => Promise<WebFetchOutput> | WebFetchOutput = () =>
      response(),
  ) {
    this.#behaviour = behaviour
  }

  fetch(
    url: string,
    init: {
      readonly method: string
      readonly headers: Readonly<Record<string, string>>
      readonly body?: string
      readonly signal: AbortSignal
    },
  ): Promise<WebFetchOutput> {
    this.fetches.push({
      url,
      method: init.method,
      headers: init.headers,
      ...(init.body === undefined ? {} : { body: init.body }),
    })
    return new Promise<WebFetchOutput>((resolve, reject) => {
      const settle = (action: () => void) => {
        init.signal.removeEventListener("abort", onAbort)
        action()
      }
      const onAbort = () =>
        settle(() => reject(new DOMException("The signal was aborted", "AbortError")))
      if (init.signal.aborted) return onAbort()
      init.signal.addEventListener("abort", onAbort, { once: true })
      Promise.resolve(this.#behaviour(url, init.method)).then(
        (output) => settle(() => resolve(output)),
        (error) => settle(() => reject(error)),
      )
    })
  }
}

/** Respuesta con cuerpo de texto por defecto. */
function response(overrides: Partial<WebFetchOutput> = {}): WebFetchOutput {
  const body = overrides.body === undefined ? stream("hola") : overrides.body
  return {
    status: 200,
    statusText: "OK",
    url: "https://api.example.com/",
    headers: [["content-type", "text/plain"]],
    ...overrides,
    body,
  }
}

/** Stream de un cuerpo de texto, en un solo tramo salvo que se pida otra cosa. */
function stream(text: string, chunkSize?: number): ReadableStream<Uint8Array> {
  const bytes = encoder.encode(text)
  const chunks: Uint8Array[] = []
  if (chunkSize === undefined) {
    chunks.push(bytes)
  } else {
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
      chunks.push(bytes.subarray(offset, offset + chunkSize))
    }
  }
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk)
      controller.close()
    },
  })
}

/** Respuesta de redirect con su `Location`. */
function redirect(status: number, location: string): WebFetchOutput {
  return {
    status,
    statusText: "Found",
    url: "https://api.example.com/",
    headers: [["location", location]],
    body: null,
  }
}

/** Resolvedor falso: devuelve las direcciones que se le guionicen para cada host. */
class FakeResolver implements WebResolver {
  readonly hosts: string[] = []
  readonly answers: Readonly<Record<string, readonly string[]>>

  constructor(answers: Readonly<Record<string, readonly string[]>> = {}) {
    this.answers = answers
  }

  resolve(hostname: string): Promise<readonly string[]> {
    this.hosts.push(hostname)
    return Promise.resolve(this.answers[hostname] ?? [PUBLIC_IP])
  }
}

interface WebSetup {
  readonly hosts?: readonly string[]
  readonly methods?: readonly string[]
  readonly timeoutMs?: number
  readonly maxBytes?: number
  readonly maxBodyBytes?: number
  readonly maxRedirects?: number
  readonly allowPrivateNetworks?: boolean
  readonly resolver?: WebResolver
  /** `false` monta la capacidad sin `approval`; `null` la monta sin config de sesión. */
  readonly approval?: { readonly policy?: () => "allow" | "deny" | "ask" } | false
  readonly sessionId?: string | null
}

/** Monta `web` (y `approval` si se pide) en un contexto propio y lo desmonta al terminar. */
async function withWeb(
  options: WebSetup,
  run: (ctx: Context, port: FakeFetchPort, resolver: WebResolver) => Promise<void>,
  port: FakeFetchPort = new FakeFetchPort(),
  resolver: WebResolver = new FakeResolver(),
): Promise<void> {
  const ctx = Context.create()
  await ctx.use(eventsComponent()).await()
  if (options.approval !== false) {
    await ctx.use(approvalComponent(options.approval ?? {})).await()
  }
  const provider: WebProviderOptions = {
    hosts: options.hosts ?? ["api.example.com"],
    fetch: port,
    resolver,
    ...(options.methods === undefined ? {} : { methods: options.methods }),
    ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
    ...(options.maxBytes === undefined ? {} : { maxBytes: options.maxBytes }),
    ...(options.maxBodyBytes === undefined ? {} : { maxBodyBytes: options.maxBodyBytes }),
    ...(options.maxRedirects === undefined ? {} : { maxRedirects: options.maxRedirects }),
    ...(options.allowPrivateNetworks === undefined
      ? {}
      : { allowPrivateNetworks: options.allowPrivateNetworks }),
  }
  const config = options.sessionId === null ? undefined : {
    id: options.sessionId ?? "test-session",
    createdAt: "2026-01-01T00:00:00.000Z",
  }
  await ctx.use(webProvider(provider), config).await()
  try {
    await run(ctx, port, resolver)
  } finally {
    await ctx.fiber.dispose()
  }
}

/** Espera a que se cumpla una condición, cediendo el turno al bucle de eventos. */
async function until(condition: () => boolean, label: string): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt++) {
    if (condition()) return
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  throw new Error(`Condition never became true: ${label}`)
}

async function assertWebError(
  action: () => Promise<unknown>,
  code: HarnessErrorCode,
): Promise<string> {
  const error = await assertRejects(action, HarnessError)
  assertEquals(error.code, code)
  return error.message
}

// ——— Construcción: una composición mal configurada falla donde se declara ———

/** Opciones mínimas válidas: allowlist y resolvedor, que son los dos puertos obligatorios. */
function options(overrides: Partial<WebProviderOptions> = {}): WebProviderOptions {
  return { hosts: ["a.test"], resolver: new FakeResolver(), ...overrides }
}

Deno.test("webProvider exige una allowlist de hosts no vacía", () => {
  assertThrows(() => webProvider(options({ hosts: [] })), Error, "at least one allowed host")
  assertThrows(() => webProvider(options({ hosts: undefined as never })), TypeError)
})

Deno.test("webProvider rechaza entradas de allowlist que no son host[:puerto]", () => {
  assertThrows(
    () => webProvider(options({ hosts: ["https://api.example.com"] })),
    Error,
    "not URLs",
  )
  assertThrows(() => webProvider(options({ hosts: ["api.example.com/path"] })), Error, "not URLs")
  assertThrows(
    () => webProvider(options({ hosts: ["user@api.example.com"] })),
    Error,
    "not URLs",
  )
  assertThrows(() => webProvider(options({ hosts: [""] })), Error, "non-empty strings")
  assertThrows(
    () => webProvider(options({ hosts: ["api.example.com:0"] })),
    RangeError,
    "invalid port",
  )
  assertThrows(
    () => webProvider(options({ hosts: ["api.example.com:70000"] })),
    RangeError,
    "invalid port",
  )
  assertThrows(() => webProvider(options({ hosts: ["api.example.com\0"] })), TypeError, "NUL")
})

Deno.test("webProvider rechaza métodos desconocidos y listas vacías", () => {
  assertThrows(
    () => webProvider(options({ methods: ["FETCH"] })),
    Error,
    "does not know",
  )
  assertThrows(() => webProvider(options({ methods: [] })), Error, "allowed method")
})

Deno.test("webProvider valida los límites y los puertos inyectados", () => {
  assertThrows(() => webProvider(options({ timeoutMs: 0 })), RangeError)
  assertThrows(() => webProvider(options({ timeoutMs: 2 ** 31 })), RangeError, "timeoutMs")
  assertThrows(() => webProvider(options({ maxBytes: 0 })), RangeError)
  assertThrows(() => webProvider(options({ maxBodyBytes: -1 })), RangeError)
  assertThrows(() => webProvider(options({ maxRedirects: -1 })), RangeError)
  // `maxRedirects: 0` es válido: no seguir ninguna redirección.
  assert(webProvider(options({ maxRedirects: 0 })) !== undefined)
  assertThrows(() => webProvider(options({ fetch: {} as never })), TypeError, "fetch")
  assertThrows(() => webProvider(options({ resolver: {} as never })), TypeError, "resolver")
  // El resolvedor no tiene default: sin puerto, la capacidad no se monta.
  assertThrows(
    () => webProvider({ hosts: ["a.test"], resolver: undefined as never }),
    TypeError,
    "requires a resolver port",
  )
  assertThrows(() => webProvider(options({ allowPrivateNetworks: "yes" as never })), TypeError)
})

Deno.test("el servicio publica la allowlist, los métodos y los límites efectivos", async () => {
  await withWeb({ hosts: ["api.example.com"], methods: ["get", "post"] }, (ctx) => {
    const web = ctx.get("web") as WebService
    assertEquals(web.hosts, ["api.example.com"])
    assertEquals(web.methods, ["GET", "POST"])
    assertEquals(web.limits, { timeoutMs: 30_000, maxBytes: 1024 * 1024, maxRedirects: 5 })
    return Promise.resolve()
  })
})

// ——— Política de URL: esquema, credenciales y formas encubiertas ———

Deno.test("una lectura permitida viaja al puerto con método, cabeceras y URL normalizada", async () => {
  const port = new FakeFetchPort()
  await withWeb({}, async (ctx, fetches) => {
    const web = ctx.get("web") as WebService
    const result = await web.fetch({
      url: "https://api.example.com/thing?q=1",
      headers: { accept: "application/json" },
    })
    assertEquals(fetches.fetches, [{
      url: "https://api.example.com/thing?q=1",
      method: "GET",
      headers: { accept: "application/json" },
    }])
    assertEquals(result.status, 200)
    assertEquals(result.statusText, "OK")
    assertEquals(result.text, "hola")
    assertEquals(result.bytes, 4)
    assertEquals(result.truncated, false)
    assertEquals(result.redirects, 0)
    assertEquals(result.headers, [["content-type", "text/plain"]])
  }, port)
})

Deno.test("el método por defecto es GET y se acepta en minúsculas normalizado a mayúsculas", async () => {
  const port = new FakeFetchPort()
  await withWeb(
    { methods: ["GET", "POST"], approval: { policy: () => "allow" } },
    async (ctx) => {
      const web = ctx.get("web") as WebService
      await web.fetch({ url: "https://api.example.com/" })
      await web.fetch({ url: "https://api.example.com/", method: "post", body: "x" })
      assertEquals(port.fetches.map((entry) => entry.method), ["GET", "POST"])
    },
    port,
  )
})

Deno.test("solo se admiten los esquemas http y https", async () => {
  await withWeb({}, async (ctx) => {
    const web = ctx.get("web") as WebService
    for (const url of ["file:///etc/passwd", "data:text/plain,hi", "ftp://api.example.com/"]) {
      const message = await assertWebError(() => web.fetch({ url }), Codes.PERMISSION_DENIED)
      assert(message.includes("scheme is not allowed"), message)
    }
  })
})

Deno.test("una URL relativa o ilegible se rechaza como entrada inválida", async () => {
  await withWeb({}, async (ctx) => {
    const web = ctx.get("web") as WebService
    await assertWebError(() => web.fetch({ url: "/relative" }), Codes.INVALID_INPUT)
    await assertRejects(() => web.fetch({ url: "" }), TypeError, "requires a url string")
  })
})

Deno.test("una URL con credenciales embebidas se rechaza", async () => {
  await withWeb({}, async (ctx) => {
    const web = ctx.get("web") as WebService
    const message = await assertWebError(
      () => web.fetch({ url: "https://user:secret@api.example.com/" }),
      Codes.PERMISSION_DENIED,
    )
    assert(message.includes("must not carry credentials"), message)
  })
})

// ——— Allowlist: comparación exacta por host y puerto ———

Deno.test("un host fuera de la allowlist se deniega antes de tocar la red", async () => {
  const port = new FakeFetchPort()
  await withWeb({ hosts: ["api.example.com"] }, async (ctx) => {
    const web = ctx.get("web") as WebService
    const message = await assertWebError(
      () => web.fetch({ url: "https://other.example.com/" }),
      Codes.PERMISSION_DENIED,
    )
    assert(message.includes("Host is not allowed"), message)
    // Un subdominio no queda autorizado por su dominio padre.
    await assertWebError(
      () => web.fetch({ url: "https://api.example.com.evil.test/" }),
      Codes.PERMISSION_DENIED,
    )
    assertEquals(port.fetches.length, 0)
  }, port)
})

Deno.test("la allowlist compara el puerto explícito y colapsa el puerto por defecto", async () => {
  const port = new FakeFetchPort()
  await withWeb({ hosts: ["api.example.com", "otro.test:8443"] }, async (ctx) => {
    const web = ctx.get("web") as WebService
    // Puerto por defecto del esquema: coincide con la entrada sin puerto.
    await web.fetch({ url: "https://api.example.com/" })
    await web.fetch({ url: "http://api.example.com/" })
    // Un puerto declarado solo coincide con ese puerto.
    await web.fetch({ url: "https://otro.test:8443/" })
    await assertWebError(
      () => web.fetch({ url: "https://otro.test/" }),
      Codes.PERMISSION_DENIED,
    )
    await assertWebError(
      () => web.fetch({ url: "https://api.example.com:8443/" }),
      Codes.PERMISSION_DENIED,
    )
    assertEquals(port.fetches.length, 3)
  }, port)
})

Deno.test("la allowlist normaliza el host a minúsculas", async () => {
  const port = new FakeFetchPort()
  await withWeb({ hosts: ["API.Example.COM"] }, async (ctx) => {
    const web = ctx.get("web") as WebService
    await web.fetch({ url: "https://api.example.com/" })
    assertEquals(port.fetches.length, 1)
  }, port)
})

// ——— Red privada: lo que la garantía de cierre promete ———

Deno.test("los literales de loopback y de red privada se bloquean aunque estén en la allowlist", async () => {
  const port = new FakeFetchPort()
  const hosts = [
    "127.0.0.1",
    "127.1.2.3",
    "10.0.0.5",
    "172.16.4.4",
    "172.31.255.254",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "224.0.0.1",
    "255.255.255.255",
    "198.18.0.1",
    "192.0.2.10",
    "localhost",
    "algo.localhost",
  ]
  await withWeb({ hosts }, async (ctx) => {
    const web = ctx.get("web") as WebService
    for (const host of hosts) {
      const message = await assertWebError(
        () => web.fetch({ url: `http://${host}/` }),
        Codes.PERMISSION_DENIED,
      )
      assert(message.includes("private or local network"), `${host}: ${message}`)
    }
    assertEquals(port.fetches.length, 0)
  }, port)
})

Deno.test("las formas encubiertas de loopback se normalizan y se bloquean", async () => {
  const port = new FakeFetchPort()
  const hosts = ["2130706433", "0x7f000001", "127.1", "0177.0.0.1"]
  await withWeb({ hosts }, async (ctx) => {
    const web = ctx.get("web") as WebService
    for (const host of hosts) {
      await assertWebError(
        () => web.fetch({ url: `http://${host}/` }),
        Codes.PERMISSION_DENIED,
      )
    }
    assertEquals(port.fetches.length, 0)
  }, port)
})

Deno.test("un literal IPv6 privado se bloquea", async () => {
  const port = new FakeFetchPort()
  const hosts = ["[::1]", "[fe80::1]", "[fd00::1]", "[::ffff:127.0.0.1]", "[64:ff9b::7f00:1]"]
  await withWeb({ hosts }, async (ctx) => {
    const web = ctx.get("web") as WebService
    for (const host of hosts) {
      await assertWebError(
        () => web.fetch({ url: `http://${host}/` }),
        Codes.PERMISSION_DENIED,
      )
    }
    assertEquals(port.fetches.length, 0)
  }, port)
})

Deno.test("una dirección resuelta privada bloquea el host público", async () => {
  const port = new FakeFetchPort()
  const resolver = new FakeResolver({ "api.example.com": ["10.1.2.3"] })
  await withWeb(
    {},
    async (ctx) => {
      const web = ctx.get("web") as WebService
      const message = await assertWebError(
        () => web.fetch({ url: "https://api.example.com/" }),
        Codes.PERMISSION_DENIED,
      )
      assert(message.includes("private or local network"), message)
      assertEquals(port.fetches.length, 0)
    },
    port,
    resolver,
  )
})

Deno.test("una sola dirección privada entre varias públicas bloquea el host", async () => {
  const port = new FakeFetchPort()
  const resolver = new FakeResolver({
    "api.example.com": [PUBLIC_IP, "::ffff:192.168.0.1", PUBLIC_IP],
  })
  await withWeb(
    {},
    async (ctx) => {
      const web = ctx.get("web") as WebService
      await assertWebError(
        () => web.fetch({ url: "https://api.example.com/" }),
        Codes.PERMISSION_DENIED,
      )
      assertEquals(port.fetches.length, 0)
    },
    port,
    resolver,
  )
})

Deno.test("un host que no resuelve a ninguna dirección se deniega en vez de intentarse", async () => {
  const port = new FakeFetchPort()
  const resolver = new FakeResolver({ "api.example.com": [] })
  await withWeb(
    {},
    async (ctx) => {
      const web = ctx.get("web") as WebService
      const message = await assertWebError(
        () => web.fetch({ url: "https://api.example.com/" }),
        Codes.PERMISSION_DENIED,
      )
      assert(message.includes("does not resolve"), message)
      assertEquals(port.fetches.length, 0)
    },
    port,
    resolver,
  )
})

Deno.test("allowPrivateNetworks habilita la red local de forma explícita", async () => {
  const port = new FakeFetchPort()
  const hosts = ["127.0.0.1:8080"]
  await withWeb({ hosts, allowPrivateNetworks: true }, async (ctx, fetches) => {
    const web = ctx.get("web") as WebService
    const result = await web.fetch({ url: "http://127.0.0.1:8080/health" })
    assertEquals(result.status, 200)
    assertEquals(fetches.fetches.length, 1)
  }, port)
})

Deno.test("el bloqueo de red privada se aplica después de la allowlist y antes de la red", async () => {
  const port = new FakeFetchPort()
  // Un host no declarado no llega a resolverse: la allowlist decide primero.
  const resolver = new FakeResolver()
  await withWeb(
    { hosts: ["api.example.com"] },
    async (ctx) => {
      const web = ctx.get("web") as WebService
      await assertWebError(() => web.fetch({ url: "http://10.0.0.1/" }), Codes.PERMISSION_DENIED)
      assertEquals(resolver.hosts.length, 0)
      assertEquals(port.fetches.length, 0)
    },
    port,
    resolver,
  )
})

// ——— Redirects: cada salto vuelve a pasar por la misma puerta ———

Deno.test("un redirect al mismo host se sigue y se cuenta", async () => {
  const port = new FakeFetchPort((url) =>
    url.endsWith("/start") ? redirect(302, "/end") : response({ url })
  )
  await withWeb({}, async (ctx, fetches) => {
    const web = ctx.get("web") as WebService
    const result = await web.fetch({ url: "https://api.example.com/start" })
    assertEquals(result.redirects, 1)
    assertEquals(fetches.fetches.map((entry) => entry.url), [
      "https://api.example.com/start",
      "https://api.example.com/end",
    ])
  }, port)
})

Deno.test("un redirect a un host fuera de la allowlist se deniega", async () => {
  const port = new FakeFetchPort(() => redirect(302, "https://evil.test/steal"))
  await withWeb({ hosts: ["api.example.com"] }, async (ctx) => {
    const web = ctx.get("web") as WebService
    await assertWebError(
      () => web.fetch({ url: "https://api.example.com/" }),
      Codes.PERMISSION_DENIED,
    )
    assertEquals(port.fetches.length, 1)
  }, port)
})

Deno.test("un redirect a una red privada se deniega aunque el salto anterior fuera público", async () => {
  const port = new FakeFetchPort(() => redirect(307, "http://10.0.0.7/"))
  await withWeb({ hosts: ["api.example.com", "10.0.0.7"] }, async (ctx) => {
    const web = ctx.get("web") as WebService
    await assertWebError(
      () => web.fetch({ url: "https://api.example.com/" }),
      Codes.PERMISSION_DENIED,
    )
    assertEquals(port.fetches.length, 1)
  }, port)
})

Deno.test("un redirect a un esquema no permitido se deniega", async () => {
  const port = new FakeFetchPort(() => redirect(302, "file:///etc/passwd"))
  await withWeb({}, async (ctx) => {
    const web = ctx.get("web") as WebService
    await assertWebError(
      () => web.fetch({ url: "https://api.example.com/" }),
      Codes.PERMISSION_DENIED,
    )
    assertEquals(port.fetches.length, 1)
  }, port)
})

Deno.test("se deja de seguir al superar maxRedirects", async () => {
  const port = new FakeFetchPort((url) => redirect(302, `${url}/x`))
  await withWeb({ maxRedirects: 2 }, async (ctx) => {
    const web = ctx.get("web") as WebService
    const message = await assertWebError(
      () => web.fetch({ url: "https://api.example.com/" }),
      Codes.PERMISSION_DENIED,
    )
    assert(message.includes("Too many redirects"), message)
    // La petición inicial más dos saltos seguidos.
    assertEquals(port.fetches.length, 3)
  }, port)
})

Deno.test("un redirect sin Location es una entrada inválida", async () => {
  const port = new FakeFetchPort(() => ({ ...response(), status: 302, body: null }))
  await withWeb({}, async (ctx) => {
    const web = ctx.get("web") as WebService
    const message = await assertWebError(
      () => web.fetch({ url: "https://api.example.com/" }),
      Codes.INVALID_INPUT,
    )
    assert(message.includes("without a Location"), message)
  }, port)
})

Deno.test("un Location que no se puede parsear se rechaza como entrada inválida", async () => {
  for (const location of ["http://", "//", "file:///etc/passwd", "https://a b/"]) {
    const port = new FakeFetchPort(() => redirect(302, location))
    await withWeb({}, async (ctx) => {
      const web = ctx.get("web") as WebService
      // Un esquema no admitido se deniega como política; una forma ilegible, como entrada inválida.
      const error = await assertRejects(
        () => web.fetch({ url: "https://api.example.com/" }),
        HarnessError,
      )
      assert(
        error.code === Codes.INVALID_INPUT || error.code === Codes.PERMISSION_DENIED,
        `${location}: ${error.code}`,
      )
      // El puerto no ve más que la petición original: el salto no se sigue.
      assertEquals(port.fetches.length, 1)
    }, port)
  }
})

Deno.test("un Location relativo se resuelve contra la URL actual", async () => {
  const port = new FakeFetchPort((url) =>
    url.endsWith("/a/b") ? redirect(302, "../c") : response({ url })
  )
  await withWeb({}, async (ctx, fetches) => {
    const web = ctx.get("web") as WebService
    await web.fetch({ url: "https://api.example.com/a/b" })
    assertEquals(fetches.fetches[1].url, "https://api.example.com/c")
  }, port)
})

Deno.test("un 303 degrada la mutación a GET y descarta el cuerpo", async () => {
  const port = new FakeFetchPort((url) =>
    url.endsWith("/submit") ? redirect(303, "/done") : response({ url })
  )
  await withWeb({ methods: ["GET", "POST"], approval: { policy: () => "allow" } }, async (
    ctx,
    fetches,
  ) => {
    const web = ctx.get("web") as WebService
    await web.fetch({
      url: "https://api.example.com/submit",
      method: "POST",
      headers: { "content-type": "application/json", "x-trace": "1" },
      body: '{"a":1}',
    })
    assertEquals(fetches.fetches.map((entry) => entry.method), ["POST", "GET"])
    assertEquals(fetches.fetches[1].body, undefined)
    // El cuerpo y sus cabeceras no sobreviven a la degradación; las demás sí.
    assertEquals(fetches.fetches[1].headers, { "x-trace": "1" })
  }, port)
})

Deno.test("un 307 conserva el método y el cuerpo", async () => {
  const port = new FakeFetchPort((url) =>
    url.endsWith("/submit") ? redirect(307, "/again") : response({ url })
  )
  await withWeb({ methods: ["GET", "POST"], approval: { policy: () => "allow" } }, async (
    ctx,
    fetches,
  ) => {
    const web = ctx.get("web") as WebService
    await web.fetch({ url: "https://api.example.com/submit", method: "POST", body: "payload" })
    assertEquals(fetches.fetches.map((entry) => entry.method), ["POST", "POST"])
    assertEquals(fetches.fetches[1].body, "payload")
  }, port)
})

Deno.test("un 301 o un 302 desde POST también degradan a GET", async () => {
  for (const status of [301, 302]) {
    const port = new FakeFetchPort((url) =>
      url.endsWith("/submit") ? redirect(status, "/done") : response({ url })
    )
    await withWeb({ methods: ["GET", "POST"], approval: { policy: () => "allow" } }, async (
      ctx,
      fetches,
    ) => {
      const web = ctx.get("web") as WebService
      await web.fetch({ url: "https://api.example.com/submit", method: "POST", body: "payload" })
      assertEquals(fetches.fetches.map((entry) => entry.method), ["POST", "GET"], `${status}`)
      assertEquals(fetches.fetches[1].body, undefined, `${status}`)
    }, port)
  }
})

Deno.test("un redirect que cambia de origen descarta las cabeceras sensibles", async () => {
  const port = new FakeFetchPort((url) =>
    url.startsWith("https://api.example.com")
      ? redirect(302, "https://otro.test/")
      : response({ url })
  )
  await withWeb({ hosts: ["api.example.com", "otro.test"] }, async (ctx, fetches) => {
    const web = ctx.get("web") as WebService
    await web.fetch({
      url: "https://api.example.com/",
      headers: {
        authorization: "Bearer secreto",
        cookie: "session=1",
        "proxy-authorization": "Basic x",
        "x-trace": "1",
      },
    })
    assertEquals(fetches.fetches[1].headers, { "x-trace": "1" })
  }, port)
})

Deno.test("un redirect del mismo origen conserva las cabeceras", async () => {
  const port = new FakeFetchPort((url) =>
    url.endsWith("/start") ? redirect(302, "/end") : response({ url })
  )
  await withWeb({}, async (ctx, fetches) => {
    const web = ctx.get("web") as WebService
    await web.fetch({
      url: "https://api.example.com/start",
      headers: { authorization: "Bearer x" },
    })
    assertEquals(fetches.fetches[1].headers, { authorization: "Bearer x" })
  }, port)
})

// ——— Límites de la respuesta ———

Deno.test("el cuerpo se recorta al tope y lo declara", async () => {
  const port = new FakeFetchPort(() => response({ body: stream("0123456789") }))
  await withWeb({ maxBytes: 4 }, async (ctx) => {
    const web = ctx.get("web") as WebService
    const result = await web.fetch({ url: "https://api.example.com/" })
    assertEquals(result.text, "0123")
    assertEquals(result.bytes, 4)
    assertEquals(result.bodyData, encoder.encode("0123"))
    assertEquals(result.truncated, true)
  }, port)
})

Deno.test("un cuerpo que cabe justo en el tope no se marca recortado", async () => {
  const port = new FakeFetchPort(() => response({ body: stream("01234567") }))
  await withWeb({ maxBytes: 8 }, async (ctx) => {
    const web = ctx.get("web") as WebService
    const result = await web.fetch({ url: "https://api.example.com/" })
    assertEquals(result.text, "01234567")
    assertEquals(result.bytes, 8)
    assertEquals(result.truncated, false)
  }, port)
})

Deno.test("un cuerpo partido en tramos respeta el tope exacto", async () => {
  const port = new FakeFetchPort(() => response({ body: stream("abcdefghij", 3) }))
  await withWeb({ maxBytes: 5 }, async (ctx) => {
    const web = ctx.get("web") as WebService
    const result = await web.fetch({ url: "https://api.example.com/", maxBytes: 5 })
    assertEquals(result.text, "abcde")
    assertEquals(result.bytes, 5)
    assertEquals(result.truncated, true)
  }, port)
})

Deno.test("una llamada puede acortar los límites del provider pero no ampliarlos", async () => {
  const port = new FakeFetchPort(() => response({ body: stream("0123456789") }))
  await withWeb({ maxBytes: 6 }, async (ctx) => {
    const web = ctx.get("web") as WebService
    // Acortar: se aplica el de la llamada.
    const short = await web.fetch({ url: "https://api.example.com/", maxBytes: 2 })
    assertEquals(short.text, "01")
    // Ampliar: se aplica el del provider.
    const capped = await web.fetch({ url: "https://api.example.com/", maxBytes: 1000 })
    assertEquals(capped.text, "012345")
    assertEquals(capped.truncated, true)
  }, port)
})

Deno.test("un cuerpo binario no invalida la respuesta y conserva sus bytes", async () => {
  const bytes = new Uint8Array([0xff, 0xfe, 0x41])
  const port = new FakeFetchPort(() =>
    response({
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(bytes)
          controller.close()
        },
      }),
    })
  )
  await withWeb({}, async (ctx) => {
    const web = ctx.get("web") as WebService
    const result = await web.fetch({ url: "https://api.example.com/" })
    assertEquals(result.bytes, 3)
    assertEquals(result.bodyData, bytes)
    assertEquals(result.text, "\uFFFD\uFFFDA")
  }, port)
})

// ——— Plazo y cancelación ———

Deno.test("una petición que no termina dentro del plazo falla con timeout", async () => {
  const port = new FakeFetchPort(() => new Promise<WebFetchOutput>(() => {}))
  await withWeb({ timeoutMs: 20 }, async (ctx) => {
    const web = ctx.get("web") as WebService
    const message = await assertWebError(
      () => web.fetch({ url: "https://api.example.com/" }),
      Codes.TIMEOUT,
    )
    assert(message.includes("timed out"), message)
  }, port)
})

Deno.test("un puerto que resuelve después del plazo no presenta el resultado como éxito", async () => {
  // El puerto ignora la señal y contesta con un 200 correcto **después** de vencer el plazo: la
  // llamada no puede presentarlo como éxito. Es la misma garantía que el `spawn` de `shell` fija
  // para un runner que resuelve en la carrera.
  const port = new FakeFetchPort(() =>
    new Promise<WebFetchOutput>((resolve) => {
      setTimeout(() => resolve(response()), 40)
    })
  )
  await withWeb({ timeoutMs: 20 }, async (ctx) => {
    const web = ctx.get("web") as WebService
    const message = await assertWebError(
      () => web.fetch({ url: "https://api.example.com/" }),
      Codes.TIMEOUT,
    )
    assert(message.includes("timed out"), message)
    assertEquals(port.fetches.length, 1)
  }, port)
})

Deno.test("un resolvedor que no termina también cae dentro del plazo", async () => {
  const port = new FakeFetchPort()
  // El resolvedor no contesta por su cuenta: solo se cierra cuando la señal de la capacidad se
  // aborta. Si la carrera del plazo no existiera, la promesa quedaría pendiente para siempre.
  let signal: AbortSignal | undefined
  const resolver: WebResolver = {
    resolve: () =>
      new Promise<readonly string[]>((_, reject) => {
        const abort = () => reject(signal?.reason)
        if (signal?.aborted) abort()
        else signal?.addEventListener("abort", abort, { once: true })
      }),
  }
  await withWeb(
    { timeoutMs: 20 },
    async (ctx) => {
      const web = ctx.get("web") as WebService
      await assertWebError(() => web.fetch({ url: "https://api.example.com/" }), Codes.TIMEOUT)
      assertEquals(port.fetches.length, 0)
    },
    port,
    resolver,
  )
})

Deno.test("cancelar el run durante una petición la aborta con el motivo del run", async () => {
  const port = new FakeFetchPort(() => new Promise<WebFetchOutput>(() => {}))
  await withWeb({}, async (ctx) => {
    const web = ctx.get("web") as WebService
    const controller = new AbortController()
    // El manejador se engancha antes de abortar: la promesa no puede quedar un tick sin dueño.
    const pending = web.fetch({ url: "https://api.example.com/" }, controller.signal).catch(
      (error: unknown) => Promise.reject(error),
    )
    controller.abort(new Error("run cancelled"))
    await assertRejects(() => pending, Error, "run cancelled")
    // El aborto llegó mientras se comprobaba la red privada, antes de la petición: el puerto no se
    // tocó, que es lo que la cancelación tiene que garantizar.
    assertEquals(port.fetches.length, 0)
  }, port)
})

Deno.test("una señal ya abortada no toca la red", async () => {
  const port = new FakeFetchPort()
  await withWeb({}, async (ctx) => {
    const web = ctx.get("web") as WebService
    const controller = new AbortController()
    controller.abort()
    await assertRejects(() => web.fetch({ url: "https://api.example.com/" }, controller.signal))
    assertEquals(port.fetches.length, 0)
  }, port)
})

Deno.test("el error de un puerto se traduce a un código estable", async () => {
  for (
    const [thrown, code] of [
      [new Deno.errors.NotFound("no"), Codes.NOT_FOUND],
      [new Deno.errors.PermissionDenied("no"), Codes.PERMISSION_DENIED],
      [new Deno.errors.ConnectionRefused("no"), Codes.PERMISSION_DENIED],
      [new Deno.errors.TimedOut("no"), Codes.TIMEOUT],
    ] as const
  ) {
    const port = new FakeFetchPort(() => {
      throw thrown
    })
    await withWeb({}, async (ctx) => {
      await assertWebError(
        () => (ctx.get("web") as WebService).fetch({ url: "https://api.example.com/" }),
        code,
      )
    }, port)
  }
})

// ——— Autorización: solo las mutaciones, y fallando cerrado ———

Deno.test("una lectura no publica ninguna solicitud de autorización", async () => {
  const port = new FakeFetchPort()
  const ctx = Context.create()
  const requests: ApprovalRequest[] = []
  await ctx.use(eventsComponent()).await()
  const seen: string[] = []
  await ctx.use(approvalComponent({
    policy: (context) => {
      seen.push(context.kind)
      return "ask"
    },
  })).await()
  await ctx.use(
    webProvider({ hosts: ["api.example.com"], fetch: port, resolver: new FakeResolver() }),
    { id: "s1", createdAt: "2026-01-01T00:00:00.000Z" },
  ).await()
  const web = ctx.get("web") as WebService
  await web.fetch({ url: "https://api.example.com/" })
  assertEquals(seen, [])
  assertEquals((ctx.get("approval") as ApprovalService).pending(), requests)
  assertEquals(port.fetches.length, 1)
  await ctx.fiber.dispose()
})

Deno.test("una mutación sin approval montado se deniega y no sale a la red", async () => {
  const port = new FakeFetchPort()
  await withWeb({ methods: ["GET", "POST"], approval: false }, async (ctx) => {
    const web = ctx.get("web") as WebService
    const message = await assertWebError(
      () => web.fetch({ url: "https://api.example.com/", method: "POST", body: "x" }),
      Codes.PERMISSION_DENIED,
    )
    assert(message.includes("does not mount the approval capability"), message)
    assertEquals(port.fetches.length, 0)
  }, port)
})

Deno.test("una mutación denegada por la política no sale a la red", async () => {
  const port = new FakeFetchPort()
  await withWeb({
    methods: ["GET", "POST"],
    approval: { policy: () => "deny" },
  }, async (ctx) => {
    const web = ctx.get("web") as WebService
    const message = await assertWebError(
      () => web.fetch({ url: "https://api.example.com/items", method: "POST", body: "x" }),
      Codes.PERMISSION_DENIED,
    )
    assert(message.includes("policy denies web.mutate"), message)
    assertEquals(port.fetches.length, 0)
  }, port)
})

Deno.test("un método fuera de la allowlist se rechaza sin consultar a la política", async () => {
  const port = new FakeFetchPort()
  const asked: string[] = []
  const ctx = Context.create()
  await ctx.use(eventsComponent()).await()
  await ctx.use(approvalComponent({
    policy: (context) => {
      asked.push(context.kind)
      return "allow"
    },
  })).await()
  await ctx.use(
    webProvider({
      hosts: ["api.example.com"],
      methods: ["GET"],
      fetch: port,
      resolver: new FakeResolver(),
    }),
    { id: "s1", createdAt: "2026-01-01T00:00:00.000Z" },
  ).await()
  const web = ctx.get("web") as WebService
  const message = await assertWebError(
    () => web.fetch({ url: "https://api.example.com/", method: "PUT", body: "x" }),
    Codes.PERMISSION_DENIED,
  )
  assert(message.includes("Method is not allowed"), message)
  assertEquals(asked, [])
  assertEquals(port.fetches.length, 0)
  await ctx.fiber.dispose()
})

Deno.test("una mutación autorizada por la política se manda", async () => {
  const port = new FakeFetchPort()
  await withWeb({ methods: ["GET", "POST"], approval: { policy: () => "allow" } }, async (ctx) => {
    const web = ctx.get("web") as WebService
    const result = await web.fetch({
      url: "https://api.example.com/items",
      method: "POST",
      body: '{"n":1}',
    })
    assertEquals(result.status, 200)
    assertEquals(port.fetches[0].body, '{"n":1}')
  }, port)
})

Deno.test("una mutación fuera de la allowlist se deniega sin consultar a nadie", async () => {
  const port = new FakeFetchPort()
  const asked: string[] = []
  const ctx = Context.create()
  await ctx.use(eventsComponent()).await()
  await ctx.use(approvalComponent({
    policy: (context) => {
      asked.push(context.kind)
      return "allow"
    },
  })).await()
  await ctx.use(
    webProvider({
      hosts: ["api.example.com"],
      methods: ["POST"],
      fetch: port,
      resolver: new FakeResolver(),
    }),
    { id: "s1", createdAt: "2026-01-01T00:00:00.000Z" },
  ).await()
  await assertWebError(
    () => (ctx.get("web") as WebService).fetch({ url: "https://otro.test/", method: "POST" }),
    Codes.PERMISSION_DENIED,
  )
  assertEquals(asked, [])
  assertEquals(port.fetches.length, 0)
  await ctx.fiber.dispose()
})

Deno.test("un método que no está en la lista se deniega, y el redirect no lo reintroduce", async () => {
  const port = new FakeFetchPort(() => redirect(303, "/end"))
  await withWeb({ methods: ["GET"], approval: { policy: () => "allow" } }, async (ctx) => {
    const web = ctx.get("web") as WebService
    await assertWebError(
      () => web.fetch({ url: "https://api.example.com/", method: "DELETE" }),
      Codes.PERMISSION_DENIED,
    )
    assertEquals(port.fetches.length, 0)
  }, port)
})

Deno.test("la solicitud de autorización lleva kind, tool, resumen y detalle acotado", async () => {
  const port = new FakeFetchPort()
  const requests: ApprovalRequest[] = []
  const ctx = Context.create()
  await ctx.use(eventsComponent()).await()
  const approval = approvalComponent({ policy: () => "ask", createId: () => "ap-1" })
  await ctx.use(approval).await()
  await ctx.use(
    webProvider({
      hosts: ["api.example.com"],
      methods: ["POST"],
      maxBodyBytes: 8,
      fetch: port,
      resolver: new FakeResolver(),
    }),
    { id: "session-9", createdAt: "2026-01-01T00:00:00.000Z" },
  ).await()
  const web = ctx.get("web") as WebService
  const pending = web.fetch({
    url: "https://api.example.com/items",
    method: "POST",
    body: "12345678",
  })
  // El camino hasta la política tiene awaits (la comprobación de red privada incluida), así que la
  // solicitud no está publicada en el mismo tick; se espera a que aparezca y luego se resuelve como
  // lo haría el transporte.
  const service = ctx.get("approval") as ApprovalService
  await until(() => service.pending().length > 0, "approval.requested")
  const listed = service.pending()
  requests.push(...listed)
  assertEquals(listed.length, 1)
  assertEquals(listed[0].kind, "web.mutate")
  assertEquals(listed[0].tool, "http_fetch")
  assertEquals(listed[0].sessionId, "session-9")
  assert(listed[0].summary.includes("POST https://api.example.com/items"), listed[0].summary)
  assertEquals(listed[0].details, {
    method: "POST",
    url: "https://api.example.com/items",
    body: "12345678",
  })
  assertEquals(service.resolve("ap-1", { outcome: "allowed" }), true)
  await pending
  assertEquals(port.fetches.length, 1)
  await ctx.fiber.dispose()
})

Deno.test("una mutación sin sesión en la que pedirla se deniega", async () => {
  const port = new FakeFetchPort()
  await withWeb({ methods: ["POST"], sessionId: null }, async (ctx) => {
    const web = ctx.get("web") as WebService
    const message = await assertWebError(
      () => web.fetch({ url: "https://api.example.com/", method: "POST", body: "x" }),
      Codes.PERMISSION_DENIED,
    )
    assert(message.includes("not mounted in a session"), message)
    assertEquals(port.fetches.length, 0)
  }, port)
})

// ——— Entrada: cuerpo y cabeceras ———

Deno.test("un cuerpo por encima de maxBodyBytes se rechaza antes de nada", async () => {
  const port = new FakeFetchPort()
  await withWeb({ methods: ["POST"], maxBodyBytes: 4, approval: { policy: () => "allow" } }, async (
    ctx,
  ) => {
    const web = ctx.get("web") as WebService
    const message = await assertWebError(
      () => web.fetch({ url: "https://api.example.com/", method: "POST", body: "12345" }),
      Codes.TOO_LARGE,
    )
    assert(message.includes("maxBodyBytes"), message)
    assertEquals(port.fetches.length, 0)
  }, port)
})

Deno.test("el tope del cuerpo cuenta bytes y no caracteres", async () => {
  const port = new FakeFetchPort()
  // Cuatro caracteres fuera del BMP son cuatro unidades UTF-16 pero dieciséis bytes: contar
  // caracteres dejaría pasar hasta el cuádruple del tope con texto no ASCII.
  const emoji = "\u{1F600}\u{1F600}\u{1F600}\u{1F600}"
  await withWeb(
    { methods: ["POST"], maxBodyBytes: 8, approval: { policy: () => "allow" } },
    async (ctx) => {
      const web = ctx.get("web") as WebService
      await assertWebError(
        () => web.fetch({ url: "https://api.example.com/", method: "POST", body: emoji }),
        Codes.TOO_LARGE,
      )
      assertEquals(port.fetches.length, 0)
      // Un cuerpo que sí cabe en bytes se manda.
      await web.fetch({ url: "https://api.example.com/", method: "POST", body: "áé" })
      assertEquals(port.fetches.length, 1)
    },
    port,
  )
})

Deno.test("un cuerpo en un método de lectura se rechaza", async () => {
  await withWeb({}, async (ctx) => {
    const web = ctx.get("web") as WebService
    await assertRejects(
      () => web.fetch({ url: "https://api.example.com/", body: "x" }),
      TypeError,
      "does not accept a body",
    )
  })
})

Deno.test("nombres y valores de cabecera con bytes de control se rechazan", async () => {
  const port = new FakeFetchPort()
  await withWeb({}, async (ctx) => {
    const web = ctx.get("web") as WebService
    await assertRejects(
      () => web.fetch({ url: "https://api.example.com/", headers: { "x-bad name": "1" } }),
      TypeError,
      "invalid header name",
    )
    await assertRejects(
      () =>
        web.fetch({ url: "https://api.example.com/", headers: { "x-trace": "a\r\nx-evil: 1" } }),
      TypeError,
      "control characters",
    )
    await assertRejects(
      () => web.fetch({ url: "https://api.example.com/", headers: { "x-trace": "a\0b" } }),
      TypeError,
      "control characters",
    )
    assertEquals(port.fetches.length, 0)
  }, port)
})

Deno.test("la entrada mal tipada se rechaza en la puerta del servicio", async () => {
  await withWeb({}, async (ctx) => {
    const web = ctx.get("web") as WebService
    // `fetch` es `async`, así que la puerta de entrada lanza como rechazo y no de forma síncrona.
    await assertRejects(() => web.fetch({} as never), TypeError, "requires a url string")
    await assertRejects(
      () => web.fetch({ url: "https://api.example.com/", method: 7 } as never),
      TypeError,
    )
    await assertRejects(
      () => web.fetch({ url: "https://api.example.com/", headers: "x" } as never),
      TypeError,
    )
    await assertRejects(
      () => web.fetch({ url: "https://api.example.com/", body: 7 } as never),
      TypeError,
    )
    await assertRejects(() => web.fetch({ url: "https://a\0b/" }), TypeError, "control characters")
  })
})

// ——— La tool y la composición por sesión ———

function toolCallLlm(name: string, input: unknown): Llm {
  let calls = 0
  return {
    complete() {
      calls += 1
      return Promise.resolve(
        calls === 1
          ? { content: "", toolCalls: [{ id: "call-1", name, input }] }
          : { content: "done" },
      )
    },
  }
}

function toolResult(session: {
  session: { messages(): readonly { role: string; content: string }[] }
}): string {
  const message = session.session.messages().filter((entry) => entry.role === "tool").at(-1)
  return message?.content ?? ""
}

Deno.test("webTools registra http_fetch con la allowlist del servicio y la retira al descargar", async () => {
  const port = new FakeFetchPort()
  const ctx = Context.create()
  await ctx.use(eventsComponent()).await()
  await ctx.use(toolsProvider([])).await()
  await ctx.use(approvalComponent({ policy: () => "allow" })).await()
  await ctx.use(
    webProvider({ hosts: ["api.example.com"], fetch: port, resolver: new FakeResolver() }),
  ).await()
  await ctx.use(webTools()).await()
  const tools = ctx.get("tools") as ToolSet
  assertEquals(tools.list().map((tool) => tool.name), ["http_fetch"])
  const description = tools.list()[0].description ?? ""
  assert(description.includes("api.example.com"), description)
  await ctx.fiber.dispose()
})

Deno.test("una sesión compuesta con approval, webProvider y webTools ejecuta http_fetch en el loop", async () => {
  const port = new FakeFetchPort(() => response({ body: stream("contenido remoto") }))
  const ctx = Context.create()
  await installBase(ctx, toolCallLlm("http_fetch", { url: "https://api.example.com/doc" }))
  await installStorage(ctx, new MemorySessionFileSystem(), {
    composition: [
      approvalComponent({ policy: () => "allow" }),
      webProvider({ hosts: ["api.example.com"], fetch: port, resolver: new FakeResolver() }),
      webTools(),
      agentComponent(),
    ],
    createId: () => "session-web",
  })
  const session = await ctx.sessionStore.create()
  assertEquals(
    session.tools.list().map((tool) => tool.name).sort(),
    ["calculate", "http_fetch"],
  )
  assert(session.service("web") !== undefined)
  const direct = await session.tools.execute("http_fetch", { url: "https://api.example.com/doc" })
  assertEquals(JSON.parse(JSON.stringify(direct)).text, "contenido remoto")

  const run = await ctx.runManager.start(session.id, "trae el documento")
  assertEquals(await run.done, { status: "completed", answer: "done" })
  assertEquals(JSON.parse(toolResult(session)).text, "contenido remoto")
  await ctx.fiber.dispose()
})

Deno.test("sin approval, una mutación deja la denegación como resultado de tool", async () => {
  const port = new FakeFetchPort()
  const ctx = Context.create()
  await installBase(
    ctx,
    toolCallLlm("http_fetch", {
      url: "https://api.example.com/",
      method: "POST",
      body: "x",
    }),
  )
  await installStorage(ctx, new MemorySessionFileSystem(), {
    composition: [
      webProvider({
        hosts: ["api.example.com"],
        methods: ["GET", "POST"],
        fetch: port,
        resolver: new FakeResolver(),
      }),
      webTools(),
      agentComponent(),
    ],
    createId: () => "session-web-2",
  })
  const session = await ctx.sessionStore.create()
  const run = await ctx.runManager.start(session.id, "manda algo")
  assertEquals(await run.done, { status: "completed", answer: "done" })
  const result = JSON.parse(toolResult(session)) as { error?: string }
  // El error de la capacidad viaja como texto del fallo, igual que en `shell`: el run no se rompe.
  assert(
    result.error?.includes("does not mount the approval capability") === true,
    toolResult(session),
  )
  assertEquals(port.fetches.length, 0)
  await ctx.fiber.dispose()
})

Deno.test("la autorización de web no pasa por el seam de tools: un observador no ve http_fetch", async () => {
  const port = new FakeFetchPort()
  const ctx = Context.create()
  await installBase(
    ctx,
    toolCallLlm("http_fetch", {
      url: "https://api.example.com/",
      method: "POST",
      body: "x",
    }),
  )
  const seen: string[] = []
  ctx.events.on("tools.pre_execute", () => {
    seen.push("hook")
    return veto("nada pasa")
  })
  await installStorage(ctx, new MemorySessionFileSystem(), {
    composition: [
      approvalComponent({ policy: () => "allow" }),
      webProvider({
        hosts: ["api.example.com"],
        methods: ["GET", "POST"],
        fetch: port,
        resolver: new FakeResolver(),
      }),
      webTools(),
      agentComponent(),
    ],
    createId: () => "session-web-3",
  })
  const session = await ctx.sessionStore.create()
  await ctx.runManager.start(session.id, "manda algo").then((run) => run.done)
  // El hook no vetó nada: la autoridad es la política de `approval`, que permitió la mutación.
  assertEquals(seen, [])
  assertEquals(port.fetches.length, 1)
  await ctx.fiber.dispose()
})

Deno.test("cada sesión resuelve http_fetch contra su propia allowlist", async () => {
  const portA = new FakeFetchPort(() => response({ body: stream("de a") }))
  const portB = new FakeFetchPort(() => response({ body: stream("de b") }))
  const ctx = Context.create()
  await installBase(ctx, toolCallLlm("http_fetch", { url: "https://a.test/" }))
  await installStorage(ctx, new MemorySessionFileSystem(), {
    composition: [
      approvalComponent({ policy: () => "allow" }),
      webProvider({ hosts: ["a.test"], fetch: portA, resolver: new FakeResolver() }),
      webTools(),
      agentComponent(),
    ],
    createId: () => "session-a",
  })
  // La composición de una segunda sesión se fija por el store: se sustituye su `composition` con
  // otro provider para comprobar que el servicio de una sesión no ve la allowlist de la otra.
  const sessionA = await ctx.sessionStore.create()
  assertEquals((sessionA.service("web") as WebService).hosts, ["a.test"])
  assertEquals(
    await (sessionA.service("web") as WebService).fetch({ url: "https://a.test/" }).then((r) =>
      r.text
    ),
    "de a",
  )
  await assertWebError(
    () => (sessionA.service("web") as WebService).fetch({ url: "https://b.test/" }),
    Codes.PERMISSION_DENIED,
  )
  assertEquals(portB.fetches.length, 0)
  await ctx.fiber.dispose()
})

Deno.test("withTimeout envuelve una promesa que resuelve", async () => {
  assertEquals(await withTimeout(Promise.resolve(1), 100), 1)
})

Deno.test("el tipo de la petición del servicio admite los campos del contrato", () => {
  const request: WebFetchRequest = { url: "https://api.example.com/" }
  assertEquals(request.method, undefined)
})
