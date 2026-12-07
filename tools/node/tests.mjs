/** Descubre los `*.test.ts` del workspace: la suite es la misma en los dos runtimes. */
import { readdirSync } from "node:fs"

export function testFiles(root) {
  const walk = (directory) => {
    const found = []
    for (const entry of readdirSync(`${root}${directory}`, { withFileTypes: true })) {
      const path = `${directory}/${entry.name}`
      if (entry.isDirectory()) found.push(...walk(path))
      else if (entry.name.endsWith(".test.ts")) found.push(path)
    }
    return found
  }
  return [
    ...walk("stroma/packages/core/tests"),
    ...walk("rorqual/tests"),
    ...walk("launcher/tests"),
    ...walk("plugins/providers/openai/tests"),
    ...walk("plugins/providers/openrouter/tests"),
    ...walk("plugins/providers/anthropic/tests"),
    ...walk("plugins/providers/google/tests"),
    ...walk("sandbox/tests"),
    ...walk("web/tests"),
  ].sort()
}
