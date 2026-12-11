import type { ListItemNode, ListNode } from '@lexical/list';
import type { LexicalEditor } from 'lexical';
import { bulletColumn } from '#client/editor/outline/bullet-hit-test';
import { getChildItems, isBodyItem } from '#client/editor/outline/list-structure';
import { $isNoteFolded } from '#client/editor/outline/fold-state';
import { $requireRootContentList } from '#client/editor/outline/schema';
import { getNestedList } from '#client/editor/outline/selection/tree';
import { $resolveViewRoot } from '#client/editor/outline/view-root';
import type { Place } from '#client/editor/outline/note-ops';

export interface Slot extends Place {
  column: HTMLElement;
  childColumn: boolean;
  folded: boolean;
}

interface Gap {
  slots: Slot[];
  rowAbove?: HTMLElement;
}

/** Visible row boundaries, each with the placements that share its height. Build once per outline or fold preview. */
export function $readDropGaps(editor: LexicalEditor, revealed: ReadonlySet<string>) {
  const view = $resolveViewRoot(editor);
  const gaps: Gap[] = [{ slots: [] }];
  function visit(parent: ListItemNode | null, list: ListNode | null) {
    const children = list ? getChildItems(list) : [];
    const folded = parent !== null && parent !== view && $isNoteFolded(parent) && !revealed.has(parent.getKey());
    const outlineChild = children.find(child => !isBodyItem(child));
    const column = outlineChild && !folded ? editor.getElementByKey(outlineChild.getKey()) : null;
    const fallback = parent && editor.getElementByKey(parent.getKey());
    function slot(position: Place['position'], sibling?: ListItemNode) {
      const element = column ?? fallback;
      if (element) gaps.at(-1)!.slots.push({ parent, position, sibling, column: element, childColumn: !column, folded });
    }
    let leadingBodies = true;
    for (const child of children) {
      const body = isBodyItem(child);
      if (folded && !body) continue;
      if (!body) leadingBodies = false;
      if (!leadingBodies && !folded) slot('before', child);
      const row = editor.getElementByKey(child.getKey());
      if (!row) continue;
      gaps.push({ slots: [], rowAbove: row });
      if (!body) visit(child, getNestedList(child));
    }
    const last = children.at(-1);
    if (last && !folded) slot('after', last);
    else slot('last');
  }
  visit(view, view ? getNestedList(view) : $requireRootContentList());
  return gaps;
}

export function findDropSlot(gaps: Gap[], x: number, y: number) {
  if (gaps.length < 2) return null;
  let low = 1;
  let high = gaps.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    const rect = gaps[mid]!.rowAbove!.getBoundingClientRect();
    if (y < rect.top + rect.height / 2) high = mid;
    else low = mid + 1;
  }
  const gap = gaps[low - 1]!;
  const top = gap.rowAbove?.getBoundingClientRect().bottom ?? gaps[1]!.rowAbove!.getBoundingClientRect().top;
  let nearest: { slot: Slot; left: number } | null = null;
  for (const slot of gap.slots) {
    const left = bulletColumn(slot.column, slot.childColumn);
    if (!nearest || Math.abs(left - x) < Math.abs(nearest.left - x)) nearest = { slot, left };
  }
  return nearest && { ...nearest, top };
}
