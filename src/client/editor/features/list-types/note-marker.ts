import { ListItemNode, ListNode } from '@lexical/list';
import { $getSelection, $getState } from 'lexical';
import type { NoteMarkerView } from '#note-sdk';
import { getContentSiblings, isBodyItem, isChildrenWrapper } from '#client/editor/outline/list-structure';
import { $getListTypeOfNotes } from '#client/editor/outline/placement';
import { noteMarkerAttributes } from '#client/editor/outline/note-marker-attributes';
import { $getNoteChecked, $hasNoteCheckbox, checkboxState, checklistState, markerState, verbatimState } from '#client/editor/outline/note-state';
import { patchListItemStateConfig } from '#client/editor/runtime/list-item-state-config';

let didPatch = false;

export function ensureNoteMarkerStateConfig(): void {
  if (didPatch) {
    return;
  }
  didPatch = true;
  patchListItemStateConfig(markerState);
  patchListItemStateConfig(checkboxState);
  patchListItemStateConfig(verbatimState);
  patchListItemStateConfig(checklistState);
  patchListItemMarkerDOM();
}

// Lexical writes checkbox semantics only for check lists, which notes don't use, so a note's own marker
// and checkbox are written as Lexical renders it. Its number depends on its siblings, so
// NoteMarkerPlugin writes it.
function patchListItemMarkerDOM(): void {
  // Lists hold no type of their own, so one whose copied notes read as numbered copies as one.
  const originalListExportDOM = ListNode.prototype.exportDOM;
  ListNode.prototype.exportDOM = function $exportDOM(this: ListNode, ...args: Parameters<ListNode['exportDOM']>) {
    const output = originalListExportDOM.apply(this, args);
    const notes = getContentSiblings(this);
    const selection = $getSelection();
    const copied = selection ? notes.filter((note) => note.isSelected(selection)) : [];
    if (!(output.element instanceof HTMLElement) || $getListTypeOfNotes(copied.length > 0 ? copied : notes) !== 'number') return output;
    const numbered = document.createElement('ol');
    for (const { name, value } of output.element.attributes) numbered.setAttribute(name, value);
    return { ...output, element: numbered };
  };

  const originalExportDOM = ListItemNode.prototype.exportDOM;
  ListItemNode.prototype.exportDOM = function $exportDOM(this: ListItemNode, ...args: Parameters<ListItemNode['exportDOM']>) {
    const output = originalExportDOM.apply(this, args);
    if (output.element instanceof HTMLElement) setAttributes(output.element, $checkboxAttributes(this, undefined));
    return output;
  };

  const original = ListItemNode.prototype.updateListItemDOM;
  ListItemNode.prototype.updateListItemDOM = function $updateListItemDOM(
    this: ListItemNode,
    ...args: Parameters<ListItemNode['updateListItemDOM']>
  ) {
    original.apply(this, args);
    if (isChildrenWrapper(this)) {
      return;
    }
    const { 'data-number': _number, ...attributes } = noteMarkerAttributes($noteMarkerViews([this])[0]!);
    setAttributes(args[1], { ...attributes, ...$checkboxAttributes(this, '-1') });
    args[1].classList.toggle('note-body', isBodyItem(this));
  };
}

// The note's own state; NoteCheckedDisplayPlugin marks a checkbox mixed from its subtree.
function $checkboxAttributes(note: ListItemNode, tabIndex: string | undefined): Record<string, string | undefined> {
  return $hasNoteCheckbox(note)
    ? { role: 'checkbox', tabIndex, 'aria-checked': String($getNoteChecked(note) === true) }
    : { role: undefined, tabIndex: undefined, 'aria-checked': undefined };
}

export function setAttributes(element: HTMLElement, attributes: Record<string, string | undefined>): void {
  for (const [name, value] of Object.entries(attributes)) {
    if (value === undefined) {
      element.removeAttribute(name);
    } else if (element.getAttribute(name) !== value) {
      element.setAttribute(name, value);
    }
  }
}

export function $getNoteMarker(note: ListItemNode): string {
  return $getState(note, markerState) ?? 'bullet';
}


/** Whether a body comes right before `note`, past the children of the note before it. */
function $followsBody(note: ListItemNode): boolean {
  let previous = note.getPreviousSibling();
  while (isChildrenWrapper(previous)) previous = previous.getPreviousSibling();
  return isBodyItem(previous);
}

/** How consecutive sibling notes' markers show, numbering each from its start or the sibling before it. */
export function $noteMarkerViews(siblings: readonly ListItemNode[]): NoteMarkerView[] {
  let previous: number | null = null;
  return siblings.map((note) => {
    if ($followsBody(note)) previous = null;
    const [kind, detail] = $getNoteMarker(note).split(':') as [NoteMarkerView['kind'], string | undefined];
    const number = kind === 'number' ? (detail === undefined ? (previous ?? 0) + 1 : Number(detail)) : null;
    previous = number;
    return {
      kind,
      number,
      headingLevel: kind === 'heading' ? Number(detail) : null,
      checkbox: $hasNoteCheckbox(note),
    };
  });
}
