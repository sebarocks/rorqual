/**
 * Loader mínimo para correr los bins, las pruebas de los arneses y los ejemplos en Node.
 *
 * A diferencia de `register.mjs`, no consulta el grafo de Deno: solo importan los paquetes del
 * workspace y `node:*`, así que un mapa estático basta y Node no necesita `deno` en `PATH`. La
 * suite completa del harness sigue usando `register.mjs`, que sí lee el grafo para resolver
 * `@std/assert`.
 */
import { register } from "node:module"
import { pathToFileURL } from "node:url"

const root = new URL("../../", import.meta.url).pathname
const bare = {
  "@rorqual/stroma": pathToFileURL(`${root}stroma/packages/core/mod.ts`).href,
  "@rorqual/harness": pathToFileURL(`${root}rorqual/mod.ts`).href,
  "@rorqual/launcher": pathToFileURL(`${root}launcher/mod.ts`).href,
  "@rorqual/webui": pathToFileURL(`${root}web/ui/mod.ts`).href,
  "@rorqual/webui/client": pathToFileURL(`${root}web/ui/src/client.ts`).href,
  "@rorqual/webui/themes": pathToFileURL(`${root}web/ui/src/themes.ts`).href,
  "@rorqual/webui/markdown": pathToFileURL(`${root}web/ui/src/markdown.ts`).href,
  "@rorqual/webui/widgets": pathToFileURL(`${root}web/ui/src/widgets.ts`).href,
  "@rorqual/web-basic": pathToFileURL(`${root}web/basic/mod.ts`).href,
  "@rorqual/web-a2ui": pathToFileURL(`${root}web/a2ui/mod.ts`).href,
  "@rorqual/sandbox": pathToFileURL(`${root}sandbox/mod.ts`).href,
  "@rorqual/providers": pathToFileURL(`${root}plugins/providers/mod.ts`).href,
  "@rorqual/providers/openai": pathToFileURL(`${root}plugins/providers/openai/mod.ts`).href,
  "@rorqual/providers/openrouter": pathToFileURL(`${root}plugins/providers/openrouter/mod.ts`).href,
  "@rorqual/providers/anthropic": pathToFileURL(`${root}plugins/providers/anthropic/mod.ts`).href,
  "@rorqual/providers/google": pathToFileURL(`${root}plugins/providers/google/mod.ts`).href,
  "@rorqual/harness-deno": pathToFileURL(`${root}hosts/deno/mod.ts`).href,
  "@rorqual/harness-node": pathToFileURL(`${root}hosts/node/mod.ts`).href,
  "@rorqual/harness-node/bun": pathToFileURL(`${root}hosts/node/mod-bun.ts`).href,
  "@rorqual/platform-deno": pathToFileURL(`${root}platforms/deno/mod.ts`).href,
  "@rorqual/platform-node": pathToFileURL(`${root}platforms/node/mod.ts`).href,
  "@rorqual/platform-bun": pathToFileURL(`${root}platforms/bun/mod.ts`).href,
}

register("./hooks.mjs", import.meta.url, { data: { bare, local: {} } })
