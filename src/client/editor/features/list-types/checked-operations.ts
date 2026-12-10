import type { ListItemNode } from '@lexical/list';
import type { SetNoteCheckedPayload } from '#client/editor/foundation/commands';
import { $requireContentItemNoteId } from '#client/editor/outline/schema';
import { $applyTree } from '../../../../headless/outline-tree/apply';
import { applyOperations, Refusal, Unchanged } from '../../../../headless/outline-tree/operations';
import { $readTree } from '../../../../headless/outline-tree/read';
import type { Document } from '../../../../headless/outline-tree/tree';

/** `tree` with each target and its descendants set as Set checked does, with the first Refusal of a target it skips. */
function checkedTargets(tree: Document, targets: readonly string[], checked: boolean): [Document, Refusal | undefined] {
  let refusal: Refusal | undefined;
  const changed = targets.reduce((current, target) => {
    try {
      return applyOperations(current, [{ op: 'setChecked', target, checked }]).tree;
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      if (!(error instanceof Unchanged)) refusal ??= error;
      return current;
    }
  }, tree);
  return [changed, refusal];
}

/**
 * `tree` with the targets checked, unchecked, or toggled: unchecked when checking would change none of them.
 * A target Set checked refuses keeps its state; when that leaves every target unchanged, the Refusal is thrown.
 */
export function checkedTree(tree: Document, targets: readonly string[], state: SetNoteCheckedPayload['state']): Document {
  let refusal: Refusal | undefined;
  for (const checked of state === 'toggle' ? [true, false] : [state === 'checked']) {
    const [changed, refused] = checkedTargets(tree, targets, checked);
    if (changed !== tree) return changed;
    refusal ??= refused;
  }
  if (refusal) throw refusal;
  return tree;
}

/** Set the targets' checked state as one change; a Refusal changes nothing. */
export function $setNotesChecked(targets: readonly ListItemNode[], state: SetNoteCheckedPayload['state']): void {
  const tree = $readTree();
  const changed = checkedTree(tree, targets.map($requireContentItemNoteId), state);
  if (changed !== tree) $applyTree(changed, tree);
}
