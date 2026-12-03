import type { DocumentNote } from '#note-sdk';

export type MenuNote = Pick<DocumentNote, 'canRename' | 'canDelete'> & { canShareWith?: () => boolean };

export const hasDocumentActions = (note: MenuNote) => note.canRename() || note.canShareWith?.() === true || note.canDelete();
