import type { SerializedLexicalNode } from 'lexical';
import type { SerializedListItemNode } from '@lexical/list';

export type SerializedNoteListItemNode = SerializedListItemNode & {
  checkState?: boolean;
  marker?: string;
  checkbox?: boolean;
  verbatim?: boolean;
  noteId?: string;
  folded?: boolean;
  children: SerializedLexicalNode[];
};
