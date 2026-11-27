/**
 * Transporte del kernel (M0b): origen, credencial, timeout, abort, framing y auditoría.
 *
 * El dialecto es falso y solo usa `llm.transport`: así se comprueba la costura que tendrán los
 * plugins de primera parte, sin red real ni proveedor.
 */
import { assertEquals, assertRejects } from "@std/assert"
import {
  directDialect,
  type LlmDialect,
  type LlmTransport,
  llmTransport,
  type ModelService,
  modelService,
  type RoutePreset,
  transportComponent,
  type TransportFraming,
} from "../mod.ts"
import "../src/contracts.ts"
import type { HarnessError } from "../src/errors.ts"

const encoder = new TextEncoder()

const ROUTE: RoutePreset = {
  id: "fake",
  dialect: "fake-transport",
  baseUrl: "https://api.fake.test/v1",
  credential: { env: ["FAKE_TOKEN"] },
}

/** Dialecto que pide un turno al transporte y devuelve los frames concatenados. */
function transportDialect(
  transport: LlmTransport,
  framing: TransportFraming = "sse",
  path = "/chat",
): LlmDialect {
  return directDialect("fake-transport", (context) => ({
    async complete(request) {
      const response = await transport.send({
        route: context.route,
        url: `${context.route.baseUrl}${path}`,
        framing,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model: context.ref.model }),
        model: context.ref,
        signal: request.signal,
      })
      const frames: string[] = []
      for await (const frame of response.frames()) {
        frames.push(frame.event === undefined ? frame.data : `${frame.event}:${frame.data}`)
      }
      return { content: `${response.status}|${frames.join("|")}` }
    },
  }))
}

function service(
  transport: LlmTransport,
  framing: TransportFraming = "sse",
  path = "/chat",
): ModelService {
  return modelService({
    providers: [{
      id: "fake",
      routes: [ROUTE],
      dialects: [transportDialect(transport, framing, path)],
      catalog: { entries: [{ id: "m" }] },
    }],
  })
}

function streamed(chunks: readonly string[], status = 200): Response {
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
        controller.close()
      },
    }),
    { status },
  )
}

function fakeFetch(
  response: Response,
  seen: { headers?: HeadersInit; body?: BodyInit | null; url?: string } = {},
): typeof globalThis.fetch {
  return (input, init) => {
    seen.url = String(input)
    seen.headers = init?.headers
    seen.body = init?.body ?? null
    return Promise.resolve(response)
  }
}

Deno.test("transporte: los frames de SSE llegan al dialecto con evento e id", async () => {
  const transport = llmTransport({
    fetch: fakeFetch(streamed([
      ": OPENROUTER PROCESSING\n\n",
      "data: uno\n",
      "data: dos\n\n",
      "event: finish\nid: 7\ndata: tres\n\n",
    ])),
    credential: () => Promise.resolve("secreto"),
  })
  const { llm } = service(transport).resolve({ provider: "fake", model: "m" })
  assertEquals(
    (await llm.complete({ messages: [], tools: [] })).content,
    "200|uno\ndos|finish:tres",
  )
})

Deno.test("transporte: ndjson y json también se enmarcan", async () => {
  const ndjson = llmTransport({
    fetch: fakeFetch(streamed(['{"a":1}\n\n{"b":2}\n', '{"c":3}'])),
    credential: () => Promise.resolve("secreto"),
  })
  const a = service(ndjson, "ndjson").resolve({ provider: "fake", model: "m" })
  assertEquals(
    (await a.llm.complete({ messages: [], tools: [] })).content,
    '200|{"a":1}|{"b":2}|{"c":3}',
  )

  const json = llmTransport({
    fetch: fakeFetch(streamed(['{"a":1}'])),
    credential: () => Promise.resolve("secreto"),
  })
  const b = service(json, "json").resolve({ provider: "fake", model: "m" })
  assertEquals((await b.llm.complete({ messages: [], tools: [] })).content, '200|{"a":1}')
})

Deno.test("transporte: no deja salir del origen de la ruta", async () => {
  const transport = llmTransport({
    fetch: fakeFetch(streamed(["data: x\n\n"])),
    credential: () => Promise.resolve("secreto"),
  })
  const error = await assertRejects(() =>
    transport.send({
      route: ROUTE,
      url: "https://evil.example/v1/chat",
      framing: "sse",
    })
  )
  assertEquals((error as HarnessError).code, "invalid_input")
  assertEquals((error as HarnessError).message.includes("https://evil.example"), true)

  const local: RoutePreset = { id: "local", dialect: "d" }
  const noBase = await assertRejects(() =>
    transport.send({ route: local, url: "http://127.0.0.1:11434/api", framing: "json" })
  )
  assertEquals((noBase as HarnessError).code, "invalid_input")
})

Deno.test("transporte: inyecta la credencial resuelta y nombra las variables si falta", async () => {
  const seen: { headers?: HeadersInit } = {}
  const transport = llmTransport({
    fetch: fakeFetch(streamed(["data: ok\n\n"]), seen),
    credential: (ref) => Promise.resolve(ref.env?.[0] === "FAKE_TOKEN" ? "abc" : undefined),
  })
  const { llm } = service(transport).resolve({ provider: "fake", model: "m" })
  await llm.complete({ messages: [], tools: [] })
  const headers = new Headers(seen.headers)
  assertEquals(headers.get("authorization"), "Bearer abc")

  const missing = llmTransport({
    fetch: fakeFetch(streamed(["data: ok\n\n"])),
  })
  const error = await assertRejects(() =>
    service(missing).resolve({ provider: "fake", model: "m" }).llm.complete({
      messages: [],
      tools: [],
    })
  )
  assertEquals((error as HarnessError).code, "missing_credential")
  assertEquals((error as HarnessError).message.includes("$FAKE_TOKEN"), true)
})

Deno.test("transporte: propaga el abort del consumidor", async () => {
  let started: () => void = () => {}
  const reached = new Promise<void>((resolve) => {
    started = resolve
  })
  const transport = llmTransport({
    fetch: (_input, init) => {
      started()
      return Promise.resolve(
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              if (init?.signal?.aborted) {
                controller.error(init.signal.reason)
                return
              }
              init?.signal?.addEventListener(
                "abort",
                () => controller.error(init.signal?.reason),
              )
            },
          }),
        ),
      )
    },
    credential: () => Promise.resolve("secreto"),
  })
  const { llm } = service(transport).resolve({ provider: "fake", model: "m" })
  const controller = new AbortController()
  const pending = llm.complete({ messages: [], tools: [], signal: controller.signal })
  // Se aborta cuando la petición ya llegó al transporte: si se aborta antes, la señal nace
  // abortada y el cuerpo falso nunca se abre.
  await reached
  controller.abort()
  const error = await assertRejects(() => pending)
  assertEquals((error as DOMException).name, "AbortError")
})

Deno.test("transporte: el plazo agotado es timeout, no un abort del consumidor", async () => {
  const transport = llmTransport({
    timeoutMs: 10,
    fetch: (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason))
      }),
    credential: () => Promise.resolve("secreto"),
  })
  const error = await assertRejects(() =>
    transport.send({
      route: ROUTE,
      url: `${ROUTE.baseUrl}/chat`,
      framing: "json",
    })
  )
  assertEquals((error as HarnessError).code, "timeout")
})

Deno.test("transporte: una línea de auditoría por petición, sin cuerpo", async () => {
  const lines: string[] = []
  const transport = llmTransport({
    fetch: fakeFetch(streamed(["data: ok\n\n"])),
    credential: () => Promise.resolve("secreto"),
    audit: (line) => lines.push(`${line.route} ${line.origin} ${line.model} ${line.status}`),
  })
  const { llm } = service(transport).resolve({ provider: "fake", model: "m" })
  await llm.complete({ messages: [], tools: [] })
  assertEquals(lines, ["fake https://api.fake.test m 200"])
})

Deno.test("transporte: transportComponent publica llm.transport", () => {
  const component = transportComponent({
    fetch: fakeFetch(streamed(["data: ok\n\n"])),
    credential: () => Promise.resolve("secreto"),
  })
  assertEquals(component.provide, ["llm.transport"])
})

Deno.test("transporte: una ruta sin credencial no pide resolvedor", async () => {
  const noAuth = llmTransport({ fetch: fakeFetch(streamed(["data: ok\n\n"])) })
  const response = await noAuth.send({
    route: { id: "open", dialect: "d", baseUrl: "https://api.fake.test" },
    url: "https://api.fake.test/x",
    framing: "json",
  })
  assertEquals(response.status, 200)
})

Deno.test("transporte: la guarda de origen se comprueba antes de tocar la red", async () => {
  let called = false
  const transport = llmTransport({
    fetch: () => {
      called = true
      return Promise.reject(new Error("network must not run"))
    },
  })
  const error = await assertRejects(() =>
    transport.send({ route: ROUTE, url: "https://evil.example/x", framing: "json" })
  )
  assertEquals((error as HarnessError).code, "invalid_input")
  assertEquals(called, false)
})
