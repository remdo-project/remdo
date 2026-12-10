import type { NotebookEntry } from '../notebooks/use-notebooks';

export const hasDocumentActions = (note: Pick<NotebookEntry, 'canRename' | 'canShareWith' | 'canDelete'>) =>
  note.canRename() || note.canShareWith() || note.canDelete();
