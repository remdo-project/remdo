import type { ListItemNode } from '@lexical/list';
import { $getState, $setState, createState } from 'lexical';

// Each note's own marker, checkbox and checked state, per docs/specs/outliner/list-types.md.

export const markerState = createState('marker', {
  parse: (value) =>
    typeof value === 'string' && /^(?:bullet|block|number(?::(?:0|[1-9]\d{0,8}))?|heading:[1-6])$/.test(value)
      ? value
      : undefined,
});

export const checkboxState = createState('checkbox', {
  parse: (value) => (value === true ? true : undefined),
});

export const verbatimState = createState('verbatim', {
  parse: (value) => (value === true ? true : undefined),
});

export const checklistState = createState('checkState', {
  parse: (value) => (value === true ? true : undefined),
});

export function $getNoteChecked(node: ListItemNode): boolean | undefined {
  return $getState(node, checklistState);
}

// Low-level storage primitive only: writes a single node's persisted checkState.
// This does not apply recursive subtree semantics.
export function $setNoteCheckedRaw(node: ListItemNode, value: boolean | undefined): void {
  $setState(node, checklistState, value === true ? true : checklistState.parse(null));
}

export function $hasNoteCheckbox(note: ListItemNode): boolean {
  return $getState(note, checkboxState) === true;
}

export function $setNoteCheckbox(note: ListItemNode, boxed: boolean): void {
  if ($hasNoteCheckbox(note) !== boxed) $setState(note, checkboxState, boxed ? true : undefined);
}

export function $setNoteMarker(note: ListItemNode, marker: string): void {
  if ($getState(note, markerState) !== marker) $setState(note, markerState, marker);
}
