import { $create, TextNode } from 'lexical';
import type { EditorConfig, LexicalNode } from 'lexical';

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
