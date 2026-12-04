import { bodyText, noteText } from '../../../headless/outline-tree/apply';
import type { Run } from '../../../headless/outline-tree/tree';
import { formatDateNodeLabel } from '../features/date/date-label';

/** The text the editor shows for an outline note read as runs, with each date as its label. */
export const outlineNoteText = (name: string | null, runs: readonly Run[]) => noteText(name, runs, formatDateNodeLabel);

/** The text the editor shows for a body's blocks, as `outlineNoteText` does for an outline note. */
export const outlineBodyText = (blocks: readonly (readonly Run[])[]) => bodyText(blocks, formatDateNodeLabel);

export type { Run };
