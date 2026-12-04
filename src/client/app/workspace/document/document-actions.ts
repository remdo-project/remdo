import type { WorkspaceEntry } from '../workspaces/use-workspaces';

export const hasDocumentActions = (note: Pick<WorkspaceEntry, 'canRename' | 'canShareWith' | 'canDelete'>) =>
  note.canRename() || note.canShareWith() || note.canDelete();
