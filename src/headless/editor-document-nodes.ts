import { ListItemNode } from '@lexical/list';
import { ElementNode } from 'lexical';
import type { LexicalNode } from 'lexical';

// The nodes editor documents stored a note's body in, which only the exporter still reads: a
// body-wrapper list item right after its note, holding one body element.

export class NoteBodyNode extends ElementNode {
  $config() {
    return this.config('note-body', { extends: ElementNode });
  }
}

export function $isNoteBodyNode(node: LexicalNode | null | undefined): node is NoteBodyNode {
  return node instanceof NoteBodyNode;
}

export class BodyWrapperNode extends ListItemNode {
  $config() {
    return this.config('note-body-wrapper', { extends: ListItemNode });
  }
}

export function isBodyWrapper(node: LexicalNode | null | undefined): node is BodyWrapperNode {
  return node instanceof BodyWrapperNode;
}
