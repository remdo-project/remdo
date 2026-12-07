import type { ListItemNode } from '@lexical/list';
import type { SetNoteCheckedPayload } from '#client/editor/foundation/commands';
import { $requireContentItemNoteId } from '#client/editor/outline/schema';
import { $applyTree } from '../../../../headless/outline-tree/apply';
import { applyOperations, Unchanged } from '../../../../headless/outline-tree/operations';
import { $readTree } from '../../../../headless/outline-tree/read';
import type { Document } from '../../../../headless/outline-tree/tree';

/** `tree` with each target and its descendants set as Set checked does, leaving a target already so. */
function checkedTargets(tree: Document, targets: readonly string[], checked: boolean): Document {
  return targets.reduce((current, target) => {
    try {
      return applyOperations(current, [{ op: 'setChecked', target, checked }]).tree;
    } catch (error) {
      if (error instanceof Unchanged) return current;
      throw error;
    }
  }, tree);
}

/**
 * `tree` with the targets checked, unchecked, or toggled: unchecked when checking would change
 * nothing, as every note under them already reads checked. A Refusal of any target leaves them all.
 */
export function checkedTree(tree: Document, targets: readonly string[], state: SetNoteCheckedPayload['state']): Document {
  if (state !== 'toggle') return checkedTargets(tree, targets, state === 'checked');
  const checked = checkedTargets(tree, targets, true);
  return checked === tree ? checkedTargets(tree, targets, false) : checked;
}

/** Set the targets' checked state as one change; a Refusal changes nothing. */
export function $setNotesChecked(targets: readonly ListItemNode[], state: SetNoteCheckedPayload['state']): void {
  const tree = $readTree();
  const changed = checkedTree(tree, targets.map($requireContentItemNoteId), state);
  if (changed !== tree) $applyTree(changed);
}
