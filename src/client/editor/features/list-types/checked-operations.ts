import type { ListItemNode } from '@lexical/list';
import type { SetNoteCheckedPayload } from '#client/editor/foundation/commands';
import { $requireContentItemNoteId } from '#client/editor/outline/schema';
import { $applyTree } from '../../../../headless/outline-tree/apply';
import { applyOperations, Refusal, Unchanged } from '../../../../headless/outline-tree/operations';
import { $readTree } from '../../../../headless/outline-tree/read';
import type { Document } from '../../../../headless/outline-tree/tree';

/**
 * `tree` with the targets checked, unchecked, or toggled: unchecked when checking would change none of them.
 * A target Set checked refuses keeps its state; when that leaves every target unchanged, the Refusal is thrown.
 * `completed` holds the targets a check changed.
 */
export function checkedTree(tree: Document, targets: readonly string[], state: SetNoteCheckedPayload['state']) {
  let refusal: Refusal | undefined;
  for (const checked of state === 'toggle' ? [true, false] : [state === 'checked']) {
    let changed = tree;
    const completed = new Set<string>();
    for (const target of targets) {
      try {
        changed = applyOperations(changed, [{ op: 'setChecked', target, checked }]).tree;
        if (checked) completed.add(target);
      } catch (error) {
        if (!(error instanceof Refusal)) throw error;
        if (!(error instanceof Unchanged)) refusal ??= error;
      }
    }
    if (changed !== tree) return { changed, completed };
  }
  if (refusal) throw refusal;
  return { changed: tree, completed: new Set<string>() };
}

/** Set checked state in one edit and return the targets newly completed by it. */
export function $setNotesChecked(targets: readonly ListItemNode[], state: SetNoteCheckedPayload['state']): ListItemNode[] | null {
  const tree = $readTree();
  const ids = targets.map($requireContentItemNoteId);
  const { changed, completed } = checkedTree(tree, ids, state);
  if (changed === tree) return null;
  $applyTree(changed, tree);
  return targets.filter((_, index) => completed.has(ids[index]!));
}
