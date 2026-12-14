/**
 * Loader mínimo para correr los bins, las pruebas de los arneses y los ejemplos en Node.
 *
 * A diferencia de `register.mjs`, no consulta el grafo de Deno: solo importan los paquetes del
 * workspace y `node:*`, así que un mapa estático basta y Node no necesita `deno` en `PATH`. La
 * suite completa del harness sigue usando `register.mjs`, que sí lee el grafo para resolver
 * `@std/assert`.
 */
import { register } from "node:module"

const root = new URL("../../", import.meta.url)
const bare = {
  "@rorqual/stroma": new URL("stroma/packages/core/mod.ts", root).href,
  "@rorqual/harness": new URL("rorqual/mod.ts", root).href,
  "@rorqual/launcher": new URL("launcher/mod.ts", root).href,
  "@rorqual/webui": new URL("web/ui/mod.ts", root).href,
  "@rorqual/webui/client": new URL("web/ui/src/client.ts", root).href,
  "@rorqual/webui/themes": new URL("web/ui/src/themes.ts", root).href,
  "@rorqual/webui/markdown": new URL("web/ui/src/markdown.ts", root).href,
  "@rorqual/webui/widgets": new URL("web/ui/src/widgets.ts", root).href,
  "@rorqual/web-basic": new URL("web/basic/mod.ts", root).href,
  "@rorqual/web-a2ui": new URL("web/a2ui/mod.ts", root).href,
  "@rorqual/sandbox": new URL("sandbox/mod.ts", root).href,
  "@rorqual/providers": new URL("plugins/providers/mod.ts", root).href,
  "@rorqual/providers/openai": new URL("plugins/providers/openai/mod.ts", root).href,
  "@rorqual/providers/openrouter": new URL("plugins/providers/openrouter/mod.ts", root).href,
  "@rorqual/providers/anthropic": new URL("plugins/providers/anthropic/mod.ts", root).href,
  "@rorqual/providers/google": new URL("plugins/providers/google/mod.ts", root).href,
  "@rorqual/harness-deno": new URL("hosts/deno/mod.ts", root).href,
  "@rorqual/harness-node": new URL("hosts/node/mod.ts", root).href,
  "@rorqual/harness-node/bun": new URL("hosts/node/mod-bun.ts", root).href,
  "@rorqual/platform-deno": new URL("platforms/deno/mod.ts", root).href,
  "@rorqual/platform-node": new URL("platforms/node/mod.ts", root).href,
  "@rorqual/platform-bun": new URL("platforms/bun/mod.ts", root).href,
}

register("./hooks.mjs", import.meta.url, { data: { bare, local: {} } })
