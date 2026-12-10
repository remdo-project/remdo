import { $create, $isLineBreakNode, $isTextNode, TextNode } from 'lexical';
import type { EditorConfig, LexicalNode } from 'lexical';
import { trim } from '../../../headless/outline-tree/runs';

/** A body's text that isn't a paragraph, such as a table or code fence, shown as its Markdown as written. */
export class BodySourceNode extends TextNode {
  $config() {
    return this.config('body-source', { extends: TextNode });
  }

  canHaveFormat(): boolean {
    return false;
  }

  createDOM(config: EditorConfig): HTMLElement {
    const element = super.createDOM(config);
    element.classList.add('body-source');
    return element;
  }
}

export function $createBodySourceNode(text: string): BodySourceNode {
  return $create(BodySourceNode).setTextContent(text);
}

export function $isBodySourceNode(node: LexicalNode | null | undefined): node is BodySourceNode {
  return node instanceof BodySourceNode;
}

/** A body's content split at its line breaks. */
export function linesOf(nodes: readonly LexicalNode[]): LexicalNode[][] {
  const lines: LexicalNode[][] = [[]];
  for (const node of nodes) {
    if ($isLineBreakNode(node)) lines.push([]);
    else lines.at(-1)!.push(node);
  }
  return lines;
}

/** Which of a body's lines are source: those holding source text, and plain text on a line next to one, as typed in a code fence. */
export function sourceLines(lines: readonly LexicalNode[][]): boolean[] {
  const source = lines.map((line) => line.some($isBodySourceNode));
  const isPlain = (line: readonly LexicalNode[]) => line.length > 0
    && line.every((node) => $isTextNode(node) && node.getFormat() === 0) && line.some((node) => trim(node.getTextContent()));
  for (const order of [lines.keys(), [...lines.keys()].reverse()]) {
    for (const index of order) {
      if (!source[index] && isPlain(lines[index]!) && (source[index - 1] || source[index + 1])) source[index] = true;
    }
  }
  return source;
}
