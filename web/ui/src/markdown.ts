/**
 * Utilidades opt-in de Markdown seguro (sin HTML) y copia de bloques de código
 * (`@rorqual/webui/markdown`).
 *
 * Independiente de cualquier burbuja o contenedor de chat: `markdownNodes` solo depende de una
 * fábrica de nodos inyectada y `enhanceCodeBlocks` enriquece cualquier contenedor con `<pre><code>`.
 */
import {
  copyCodeText as rawCopyCodeText,
  enhanceCodeBlocks as rawEnhanceCodeBlocks,
  extractCodeLanguage as rawExtractCodeLanguage,
} from "../lib/code-copy.js"
import { markdownNodes as rawMarkdownNodes } from "../lib/markdown.js"

/** Fábrica de nodos para `markdownNodes`, compatible con DOM real o nodos virtuales. */
export interface MarkdownFactory<TNode = unknown> {
  (tag: string, props?: Record<string, string>, children?: TNode[]): TNode
  text(value: string): TNode
}

/** Interfaz mínima de portapapeles inyectable para `copyCodeText` y `enhanceCodeBlocks`. */
export interface ClipboardLike {
  readonly writeText?: (value: string) => Promise<void>
}

/** Elemento mínimo compatible con `enhanceCodeBlocks` (satisfecho por `Element` y mocks). */
export interface CodeBlockContainer {
  readonly ownerDocument?: unknown
  querySelectorAll(selector: string): Iterable<unknown>
}

/** Opciones para `enhanceCodeBlocks`. */
export interface EnhanceCodeBlocksOptions {
  readonly clipboard?: ClipboardLike
  readonly resetMs?: number
  readonly schedule?: (fn: () => void, ms: number) => unknown
  readonly cancel?: (id: unknown) => void
}

/** Convierte texto Markdown a una lista de nodos seguros mediante la fábrica inyectada. */
export function markdownNodes<TNode = unknown>(
  text: string,
  create: MarkdownFactory<TNode>,
): TNode[] {
  return rawMarkdownNodes(text, create as never) as TNode[]
}

/** Extrae el identificador de lenguaje de una clase `language-<lang>`. */
export function extractCodeLanguage(className: string | null | undefined): string {
  return rawExtractCodeLanguage(className)
}

/** Copia texto usando `clipboard.writeText` o respaldo con documento si está disponible. */
export function copyCodeText(
  text: string,
  clipboard?: ClipboardLike,
  doc?: unknown,
): Promise<boolean> {
  return rawCopyCodeText(text, clipboard, doc as never)
}

/** Envuelve cada `<pre><code>` del contenedor con cabecera de lenguaje y botón «Copiar». */
export function enhanceCodeBlocks(
  container: CodeBlockContainer | null | undefined,
  options?: EnhanceCodeBlocksOptions,
): void {
  rawEnhanceCodeBlocks(container as never, options)
}
