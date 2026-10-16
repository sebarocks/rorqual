import type { ToolDefinition } from "./contracts.ts"

export function calculateTool(): ToolDefinition {
  return {
    name: "calculate",
    description: "Evaluate a basic arithmetic expression.",
    inputSchema: {
      type: "object",
      properties: { expression: { type: "string" } },
      required: ["expression"],
      additionalProperties: false,
    },
    execute(input) {
      if (!isRecord(input) || typeof input.expression !== "string") {
        throw new TypeError("calculate requires an expression string")
      }
      return evaluate(input.expression)
    },
  }
}

function evaluate(source: string): number {
  let position = 0
  const peek = () => source[position]
  const skipSpaces = () => {
    while (source[position] === " ") position++
  }
  const consume = (character: string) => {
    skipSpaces()
    if (peek() !== character) return false
    position++
    return true
  }
  const parseNumber = (): number => {
    skipSpaces()
    const start = position
    while ((peek() >= "0" && peek() <= "9") || peek() === ".") position++
    if (start === position) throw new Error("Expected a number")
    const value = Number(source.slice(start, position))
    if (!Number.isFinite(value)) throw new Error("Invalid number")
    return value
  }
  const parseFactor = (): number => {
    if (consume("-")) return -parseFactor()
    if (consume("(")) {
      const value = parseExpression()
      if (!consume(")")) throw new Error("Expected closing parenthesis")
      return value
    }
    return parseNumber()
  }
  const parseTerm = (): number => {
    let value = parseFactor()
    while (true) {
      if (consume("*")) value *= parseFactor()
      else if (consume("/")) value /= parseFactor()
      else return value
    }
  }
  const parseExpression = (): number => {
    let value = parseTerm()
    while (true) {
      if (consume("+")) value += parseTerm()
      else if (consume("-")) value -= parseTerm()
      else return value
    }
  }
  const value = parseExpression()
  skipSpaces()
  if (position !== source.length) throw new Error("Unexpected token in expression")
  if (!Number.isFinite(value)) throw new Error("Calculation was not finite")
  return value
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}
