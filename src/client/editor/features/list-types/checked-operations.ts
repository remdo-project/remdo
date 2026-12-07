import type { ListItemNode } from '@lexical/list';
import { $requireContentItemNoteId } from '#client/editor/outline/schema';
import { $applyTree } from '../../../../headless/outline-tree/apply';
import { applyOperations, isChecked, Unchanged } from '../../../../headless/outline-tree/operations';
import { $readTree } from '../../../../headless/outline-tree/read';
import { inOrder } from '../../../../headless/outline-tree/track';
import type { Document } from '../../../../headless/outline-tree/tree';

/**
 * `tree` with each target and its descendants checked or unchecked, as Set checked does, leaving
 * a target already so. A Refusal of any target leaves them all.
 */
export function checkedTargets(tree: Document, targets: readonly string[], checked: boolean): Document {
  return targets.reduce((current, target) => {
    try {
      return applyOperations(current, [{ op: 'setChecked', target, checked }]).tree;
    } catch (error) {
      if (error instanceof Unchanged) return current;
      throw error;
    }
  }, tree);
}

/** Toggling's one decision over the targets: unchecked when every note under them already reads checked. */
export function toggledState(tree: Document, targets: readonly string[]): boolean {
  const wanted = new Set(targets);
  return !inOrder(tree.children).filter((note) => wanted.has(note.cacheId!)).every((target) =>
    inOrder([target]).every((note) => note.kind !== 'outline' || isChecked(note)));
}

/** Check or uncheck the targets and their descendants as one change; a Refusal changes nothing. */
export function $setNotesChecked(targets: readonly ListItemNode[], checked: boolean): void {
  const tree = $readTree();
  const changed = checkedTargets(tree, targets.map($requireContentItemNoteId), checked);
  if (changed !== tree) $applyTree(changed);
}

export function $toggleNotesChecked(targets: readonly ListItemNode[]): void {
  const tree = $readTree();
  const ids = targets.map($requireContentItemNoteId);
  const changed = checkedTargets(tree, ids, toggledState(tree, ids));
  if (changed !== tree) $applyTree(changed);
}
