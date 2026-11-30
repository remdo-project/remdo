import { $isListNode, ListItemNode } from '@lexical/list';
import { $ariaChecked } from './checked-display';
import { $getState } from 'lexical';
import type { NoteMarkerView } from '#note-sdk';
import { isWrapperItem } from '#client/editor/outline/list-structure';
import { noteMarkerAttributes } from '#client/editor/outline/note-marker-attributes';
import { $hasNoteCheckbox, checkboxState, markerState, verbatimState } from '#client/editor/outline/note-state';
import { $getListTypeOfList, $readsAsCheckList } from '#client/editor/outline/placement';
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
  patchListItemMarkerDOM();
}

// Lexical writes checkbox semantics only for check lists, which notes don't use, so each note's own
// marker and checkbox attributes are written as Lexical renders the item. Its number depends on its
// siblings and is written by NoteMarkerPlugin.
function patchListItemMarkerDOM(): void {
  const originalExportDOM = ListItemNode.prototype.exportDOM;
  ListItemNode.prototype.exportDOM = function $exportDOM(this: ListItemNode, ...args: Parameters<ListItemNode['exportDOM']>) {
    const output = originalExportDOM.apply(this, args);
    // Importers read any list holding a checkbox item as a check list, so copied HTML marks
    // checkboxes only in lists where every note has one.
    const list = this.getParent();
    const shown = $isListNode(list) && $getListTypeOfList(list) === 'check' && $hasNoteCheckbox(this);
    if (output.element instanceof HTMLElement) setAttributes(output.element, $checkboxAttributes(this, shown, undefined));
    return output;
  };

  const original = ListItemNode.prototype.updateListItemDOM;
  ListItemNode.prototype.updateListItemDOM = function $updateListItemDOM(
    this: ListItemNode,
    ...args: Parameters<ListItemNode['updateListItemDOM']>
  ) {
    original.apply(this, args);
    if (isWrapperItem(this)) {
      return;
    }
    // The number and checkbox depend on the note's siblings, so NoteMarkerPlugin writes them; Lexical's
    // render drops a shown checkbox's semantics, which this restores.
    const [view] = $noteMarkerViews([this]);
    const { 'data-number': _number, 'data-checkbox': _checkbox, ...attributes } = noteMarkerAttributes(view!);
    const dom = args[1];
    setAttributes(dom, { ...attributes, ...$checkboxAttributes(this, dom.dataset.checkbox === 'true', '-1') });
  };
}

export function $checkboxAttributes(note: ListItemNode, shown: boolean, tabIndex: string | undefined): Record<string, string | undefined> {
  return shown
    ? { role: 'checkbox', tabIndex, 'aria-checked': $ariaChecked(note) }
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


/**
 * How consecutive sibling notes' markers show, numbering each from its start or the note before it,
 * with checkboxes where the siblings read as a check list.
 */
export function $noteMarkerViews(siblings: readonly ListItemNode[]): NoteMarkerView[] {
  const checkList = $readsAsCheckList(siblings);
  let previous: number | null = null;
  return siblings.map((note) => {
    const [kind, detail] = $getNoteMarker(note).split(':') as [NoteMarkerView['kind'], string | undefined];
    const number = kind === 'number' ? (detail === undefined ? (previous ?? 0) + 1 : Number(detail)) : null;
    previous = number;
    return {
      kind,
      number,
      headingLevel: kind === 'heading' ? Number(detail) : null,
      checkbox: checkList && $hasNoteCheckbox(note),
    };
  });
}
