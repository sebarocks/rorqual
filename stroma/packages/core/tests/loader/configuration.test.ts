import { assertEquals, assertThrows } from "@std/assert"
import {
  type ComponentEntry,
  CONFIGURATION_VERSION,
  ErrorCode,
  normalizeEntries,
  parseConfiguration,
  serializeConfiguration,
  StromaError,
} from "@rorqual/stroma"

Deno.test("normalizeEntries valida y conserva los campos", () => {
  const entries = normalizeEntries([{ id: "a", url: "./a.ts", config: { n: 1 }, disabled: true }])
  assertEquals(entries, [{ id: "a", url: "./a.ts", config: { n: 1 }, disabled: true }])
})

Deno.test("normalizeEntries rechaza un id duplicado", () => {
  const error = assertThrows(
    () => normalizeEntries([{ id: "a", url: "./a.ts" }, { id: "a", url: "./b.ts" }]),
    StromaError,
  )
  assertEquals(error.code, ErrorCode.DUPLICATE_ENTRY)
})

Deno.test("normalizeEntries rechaza una entrada malformada", () => {
  const error = assertThrows(() => normalizeEntries([{ id: "", url: "./a.ts" }]), StromaError)
  assertEquals(error.code, ErrorCode.INVALID_ENTRY)
})

Deno.test("parseConfiguration exige la versión soportada", () => {
  const error = assertThrows(() => parseConfiguration({ version: 99, entries: [] }), StromaError)
  assertEquals(error.code, ErrorCode.INVALID_ENTRY)
})

Deno.test("serializeConfiguration produce un formato versionado reversible", () => {
  const entries: ComponentEntry[] = [{ id: "a", url: "./a.ts" }]
  const configuration = { version: CONFIGURATION_VERSION, entries }
  const parsed = parseConfiguration(JSON.parse(serializeConfiguration(configuration)))
  assertEquals(parsed.version, CONFIGURATION_VERSION)
  assertEquals(parsed.entries.map((entry) => entry.url), ["./a.ts"])
})
