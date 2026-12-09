import { $isLinkNode } from '@lexical/link';
import { $getNoteChecked, $hasNoteCheckbox, markerState, verbatimState } from '#client/editor/outline/note-state';
import type { ListItemNode, ListNode } from '@lexical/list';
import type { LexicalNode, TextFormatType } from 'lexical';
import { $getRoot, $getState, $isLineBreakNode, $isTextNode } from 'lexical';
import { $isDateNode } from '#client/editor/features/date/date-node';
import { linesOf, sourceLines } from '#client/editor/outline/body-source-node';
import { getChildItems } from '#client/editor/outline/list-structure';
import { $resolveRootContentList } from '#client/editor/outline/schema';
import { getNestedList } from '#client/editor/outline/selection/tree';
import { $getNoteId } from '#client/editor/runtime/note-ids/note-id-state';
import { $getDocumentTextId, $hasTextId } from '#client/editor/runtime/note-ids/text-id-state';
import { isPlainText, normalizeRuns, splitName, trim, trimRuns, trimVerbatim, withStrike } from './runs';
import type { Document, Mark, Marker, OutlineNote, Run, TreeNote } from './tree';

export const FORMAT_MARKS: ReadonlyArray<[TextFormatType, Mark]> = [
  ['bold', 'bold'], ['code', 'code'], ['italic', 'italic'], ['strikethrough', 'strike'], ['underline', 'underline'],
];

export const isNumbered = (note: TreeNote | undefined) => note?.kind === 'outline' && note.marker.kind === 'number';

/** A start of 1 counts only right after a numbered note, where it starts the numbering again. */
export function markerFromEditor(marker: string | undefined, afterNumber: boolean): Marker {
  if (marker === undefined) return { kind: 'bullet' };
  const [kind, value] = marker.split(':');
  if (kind === 'heading') return { kind: 'heading', level: Number(value) };
  if (kind === 'number') {
    return { kind: 'number', start: value === undefined || (value === '1' && !afterNumber) ? null : Number(value) };
  }
  return { kind: 'bullet' };
}

/** The document the editor holds, as the outline tree. Call inside an editor read or update. */
export function $readTree(): Document {
  const list = $resolveRootContentList();
  return { id: $getDocumentTextId($getRoot()), children: list ? $readNotes(list) : [] };
}

function $readNotes(list: ListNode): TreeNote[] {
  const notes: TreeNote[] = [];
  for (const item of getChildItems(list)) {
    const note = $readNote(item, { afterNumber: isNumbered(notes.at(-1)) });
    notes.push(note);
    // A body has no children, so notes nested under one read as the notes after it.
    const nested = note.kind === 'body' ? getNestedList(item) : null;
    if (nested) notes.push(...$readNotes(nested));
  }
  return notes;
}


/** A checked note without a checkbox writes its text struck through. */
export function $readNote(item: ListItemNode, { children = true, afterNumber = false, boxed = $hasNoteCheckbox(item) } = {}): TreeNote {
  const cacheId = $getNoteId(item);
  const marker = $getState(item, markerState);
  if (marker === 'block') return { kind: 'body', blocks: $bodyBlocks(item.getChildren()), cacheId };
  const checked = $getNoteChecked(item) === true;
  const note: OutlineNote = {
    kind: 'outline',
    marker: markerFromEditor(marker, afterNumber),
    checkbox: boxed ? (checked ? 'checked' : 'open') : null,
    name: null,
    runs: [],
    id: $hasTextId(item) ? cacheId : null,
    cacheId,
    children: [],
  };
  if ($getState(item, verbatimState) === true) {
    const { name, rest } = splitName(item.getTextContent());
    note.name = name;
    const source = trimVerbatim(rest);
    note.runs = source ? [{ kind: 'verbatim', text: source }] : [];
  } else {
    const { name, runs } = $nameAndRuns(item.getChildren());
    note.name = name;
    note.runs = trimRuns(normalizeRuns(checked && !boxed ? withStrike(runs, true) : runs));
  }
  const nested = children ? getNestedList(item) : null;
  if (nested) note.children = $readNotes(nested);
  return note;
}

/** Only plain text before any formatting or link can hold a name, as in the text format. */
function $splitLead(nodes: readonly LexicalNode[]) {
  const runs = $runsOf(nodes);
  let plain = 0;
  while (isPlainText(runs[plain])) plain += 1;
  const lead = runs.slice(0, plain).map((run) => (run as Extract<Run, { kind: 'text' }>).text).join('');
  const { name, rest } = splitName(lead);
  return { runs, plain, name, asTyped: name === null && rest === lead, rest };
}

/** Whether a note's content reads as typed: no name taken from it and no escape dropped. */
export function $readsAsTyped(nodes: readonly LexicalNode[]): boolean {
  return $splitLead(nodes).asTyped;
}

function $nameAndRuns(nodes: readonly LexicalNode[]): { name: string | null; runs: Run[] } {
  const { runs, plain, name, asTyped, rest } = $splitLead(nodes);
  if (asTyped) return { name: null, runs };
  const tail = runs.slice(plain);
  return { name, runs: rest ? [{ kind: 'text', text: rest, marks: [] }, ...tail] : tail };
}

/**
 * A body's blocks from its content: its paragraphs, which blank lines and source lines divide, a
 * paragraph's line breaks being hard breaks, and the source between them as written.
 */
export function $bodyBlocks(nodes: readonly LexicalNode[]): Run[][] {
  const lines = linesOf(nodes);
  const isSource = sourceLines(lines);
  const blocks: Run[][] = [];
  let source: string[] = [];
  let paragraph: LexicalNode[][] = [];
  const flushSource = () => {
    const text = source.join('\n').replace(/\n+$/, '');
    if (trim(text)) blocks.push([{ kind: 'verbatim', text }]);
    source = [];
  };
  const flushParagraph = () => {
    const read = paragraph.flatMap((line, index): Run[] => [...(index > 0 ? [{ kind: 'break' } as const] : []), ...$runsOf(line, true)]);
    const runs = trimRuns(asWrittenLines(normalizeRuns(read)));
    if (runs.length > 0) blocks.push(runs);
    paragraph = [];
  };
  for (const [index, line] of lines.entries()) {
    if (isSource[index]) {
      flushParagraph();
      source.push(line.map((node) => node.getTextContent()).join(''));
    } else if (line.every((node) => $isTextNode(node) && !trim(node.getTextContent()))) {
      flushParagraph();
      if (source.length > 0) source.push('');
    } else {
      flushSource();
      paragraph.push(line);
    }
  }
  flushParagraph();
  flushSource();
  return blocks;
}

/**
 * A paragraph's runs as its written text reads back: a line after a hard break starts at its text,
 * and a break ending the paragraph would write a literal backslash.
 */
function asWrittenLines(runs: readonly Run[]): Run[] {
  const lines = runs.flatMap((run, index): Run[] => {
    if (run.kind !== 'text' || run.marks.includes('code') || runs[index - 1]?.kind !== 'break') return [run];
    // The parser skips only spaces and tabs after a hard break.
    const text = run.text.replace(/^[ \t]+/, '');
    return text ? [{ ...run, text }] : [];
  });
  while (lines.at(-1)?.kind === 'break') lines.pop();
  return lines;
}

export function $runsOf(nodes: readonly LexicalNode[], breaks = false): Run[] {
  const runs: Run[] = [];
  for (const node of nodes) {
    if ($isTextNode(node)) {
      const marks = FORMAT_MARKS.filter(([format]) => node.hasFormat(format)).map(([, mark]) => mark);
      runs.push({ kind: 'text', text: node.getTextContent(), marks });
    } else if ($isLineBreakNode(node)) {
      // In a note's text, a line break reads as the space a joined continuation line becomes.
      runs.push(breaks ? { kind: 'break' } : { kind: 'text', text: ' ', marks: [] });
    } else if ($isLinkNode(node)) {
      // A hard break in a link's label would read back as the whole paragraph's source.
      runs.push({ kind: 'link', href: node.getURL(), runs: $runsOf(node.getChildren()) });
    } else if ($isDateNode(node)) {
      runs.push({ kind: 'date', date: node.getIsoDate() });
    }
  }
  return runs;
}
