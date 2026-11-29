import type { ListItemNode } from '@lexical/list';
import { $getState, $setState } from 'lexical';
import { getContentSiblings } from './list-structure';
import { getContentSiblingsForItem, getNestedList, getParentContentItem } from './selection/tree';
import type { ChildConversion } from '#note-sdk';
import { $getNoteChecked, $hasNoteCheckbox, checkboxState, markerState } from './note-state';

// Placement, conversion and checkbox rules: docs/specs/outliner/list-types.md.

const $isHeading = (item: ListItemNode) => $getState(item, markerState)?.startsWith('heading:') === true;

/** An outline note other than a heading, which the rules count as a sibling. */
export const $counts = (item: ListItemNode) => $getState(item, markerState) !== 'block' && !$isHeading(item);

const withoutStart = (marker: string | undefined) => (marker?.startsWith('number') ? 'number' : 'bullet');

// A number keeps its start when its list converts to numbers.
const $changesMarker = (item: ListItemNode, marker: 'bullet' | 'number') => withoutStart($getState(item, markerState)) !== marker;

const $setCheckbox = (item: ListItemNode, boxed: boolean) => {
  if (($getState(item, checkboxState) === true) !== boxed) $setState(item, checkboxState, boxed ? true : undefined);
};

const $allBoxed = (items: readonly ListItemNode[]) => items.length > 0 && items.every($hasNoteCheckbox);

/** Gives a note that lands where it was created or moved the marker and checkbox its place calls for. */
export function $placeNote(item: ListItemNode): void {
  if (!$counts(item)) return;
  const siblings = getContentSiblingsForItem(item);
  const index = siblings.findIndex((sibling) => sibling.is(item));
  const before = siblings.slice(0, index).reverse().find($counts);
  const after = siblings.slice(index + 1).find($counts);
  const parent = getParentContentItem(item);
  const source = before ?? after ?? (parent && !$isHeading(parent) ? parent : null);
  const marker = withoutStart(source ? $getState(source, markerState) : undefined);
  if ($getState(item, markerState) !== marker) $setState(item, markerState, marker);
  if ($getNoteChecked(item) === true) {
    $setCheckbox(item, true);
    return;
  }
  const others = siblings.filter((sibling) => !sibling.is(item) && $counts(sibling));
  // A first child's boxes follow its parent's level, the parent included.
  const parentLevel = parent ? getContentSiblingsForItem(parent).filter($counts) : [];
  $setCheckbox(item, others.length > 0 ? $allBoxed(others) : index === 0 && $allBoxed(parentLevel));
}

/** The children a conversion acts on: the note's own, other than headings and bodies. */
export function $convertedChildren(note: ListItemNode): ListItemNode[] {
  const list = getNestedList(note);
  return list ? getContentSiblings(list).filter($counts) : [];
}


/** Whether a note's children are a check list: every one has a checkbox. */
export function $childrenAreCheckList(note: ListItemNode): boolean {
  return $allBoxed($convertedChildren(note));
}

/** Converts a note's children, as Type conversion describes; deeper notes keep theirs. */
export function $convertChildren(note: ListItemNode, conversion: ChildConversion): void {
  for (const child of $convertedChildren(note)) {
    if (conversion === 'bullet' || conversion === 'number') {
      if ($changesMarker(child, conversion)) $setState(child, markerState, conversion);
    } else if (conversion === 'check') {
      $setCheckbox(child, true);
    } else if ($getNoteChecked(child) !== true) {
      $setCheckbox(child, false);
    }
  }
}

/** Whether converting a note's children to `marker` would change any of their markers. */
export function $conversionChangesMarkers(note: ListItemNode, marker: 'bullet' | 'number'): boolean {
  return $convertedChildren(note).some((child) => $changesMarker(child, marker));
}


/** The conversions the note menu offers: those that would change a marker, then adding or removing checkboxes. */
export function $childConversions(note: ListItemNode): ChildConversion[] {
  if ($convertedChildren(note).length === 0) return [];
  const markers = (['number', 'bullet'] as const).filter((marker) => $conversionChangesMarkers(note, marker));
  return [...markers, $childrenAreCheckList(note) ? 'removeCheckboxes' : 'check'];
}
