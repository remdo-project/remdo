import { ListItemNode } from '@lexical/list';
import { $ariaChecked } from './checked-display';
import { $getState } from 'lexical';
import type { NoteMarkerView } from '#note-sdk';
import { isWrapperItem } from '#client/editor/outline/list-structure';
import { $getNoteChecked, $hasNoteCheckbox, checkboxState, checklistState, markerState, verbatimState } from '#client/editor/outline/note-state';
import { $readsAsCheckList, $showsCheckbox } from '#client/editor/outline/placement';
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

// Lexical writes checkbox semantics only for check lists, which notes don't use. A note's own marker
// attributes are written as Lexical renders it; its number and checkbox depend on its siblings, so
// NoteMarkerPlugin writes them.
function patchListItemMarkerDOM(): void {
  const originalExportDOM = ListItemNode.prototype.exportDOM;
  ListItemNode.prototype.exportDOM = function $exportDOM(this: ListItemNode, ...args: Parameters<ListItemNode['exportDOM']>) {
    const output = originalExportDOM.apply(this, args);
    // Importers read a checkbox as true or false only.
    const checked = $getNoteChecked(this) === true ? 'true' : 'false';
    if (output.element instanceof HTMLElement) setAttributes(output.element, $checkboxAttributes($showsCheckbox(this), checked, undefined));
    return output;
  };

  const original = ListItemNode.prototype.updateListItemDOM;
  ListItemNode.prototype.updateListItemDOM = function $updateListItemDOM(
    this: ListItemNode,
    ...args: Parameters<ListItemNode['updateListItemDOM']>
  ) {
    const dom = args[1];
    const ariaChecked = dom.getAttribute('aria-checked');
    original.apply(this, args);
    if (isWrapperItem(this)) {
      return;
    }
    const [kind, detail] = $getNoteMarker(this).split(':');
    setAttributes(dom, { 'data-marker': kind, 'data-heading-level': kind === 'heading' ? detail : undefined });
    // Lexical's render drops a shown checkbox's semantics, which this puts back as they were.
    if (dom.dataset.checkbox === 'true') setAttributes(dom, $checkboxAttributes(true, ariaChecked ?? $ariaChecked(this), '-1'));
  };
}

export function $checkboxAttributes(shown: boolean, ariaChecked: string, tabIndex: string | undefined): Record<string, string | undefined> {
  return shown
    ? { role: 'checkbox', tabIndex, 'aria-checked': ariaChecked }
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
