import { ListItemNode } from '@lexical/list';
import type { SerializedListItemNode } from '@lexical/list';
import { ElementNode } from 'lexical';
import type { LexicalNode } from 'lexical';

// The nodes editor documents stored a note's body in, which only the exporter still reads: a
// body-wrapper list item right after its note, holding one body element.

export class NoteBodyNode extends ElementNode {
  $config() {
    return this.config('note-body', { extends: ElementNode });
  }

  createDOM(): HTMLElement {
    return document.createElement('div');
  }

  updateDOM(): boolean {
    return false;
  }
}

export function $isNoteBodyNode(node: LexicalNode | null | undefined): node is NoteBodyNode {
  return node instanceof NoteBodyNode;
}

export class BodyWrapperNode extends ListItemNode {
  $config() {
    return this.config('note-body-wrapper', { extends: ListItemNode });
  }

  createDOM(): HTMLElement {
    return document.createElement('li');
  }

  updateDOM(): boolean {
    return false;
  }

  exportJSON(): SerializedListItemNode {
    const { checked: _checked, value: _value, ...element } = super.exportJSON();
    return element as SerializedListItemNode;
  }
}

export function isBodyWrapper(node: LexicalNode | null | undefined): node is BodyWrapperNode {
  return node instanceof BodyWrapperNode;
}
