// TODO: add unit tests covering every helper in this module.
import type { ListItemNode, ListNode } from '@lexical/list';
import { $createListItemNode, $createListNode, $isListItemNode, $isListNode } from '@lexical/list';
import type { LexicalNode } from 'lexical';
import { $getNodeByKey, $getState } from 'lexical';
import { markerState } from '#client/editor/outline/note-state';
import { reportInvariant } from '#client/editor/foundation/invariant';

// Treat wrapper nodes strictly: a wrapper must contain exactly one list child and nothing else.
// Lexical's isNestedListNode only checks that the first child is a list, but we avoid that looseness
// because destructive operations (remove/move/merge) could drop extra content if we misclassify.
// The brand keeps the predicate genuinely narrowing: an unbranded intersection is structurally
// satisfied by plain ListItemNode, so ts/no-unnecessary-condition reads every call on an
// already-ListItemNode value as unfalsifiable. Lexical brands $isNestedListNode the same way.
declare const ChildrenWrapperBrand: unique symbol;
type ChildListItemNode = ListItemNode & {
  getFirstChild: () => ListNode;
  [ChildrenWrapperBrand]: never;
};

export const isChildrenWrapper = (
  node: LexicalNode | null | undefined
): node is ChildListItemNode => {
  if (!$isListItemNode(node)) {
    return false;
  }

  const children = node.getChildren();
  if (!$isListNode(children[0] ?? null)) {
    return false;
  }

  if (children.length !== 1) {
    reportInvariant({
      message: 'List item wrapper has unexpected children',
      context: { key: node.getKey(), childTypes: children.map((child) => child.getType()) },
    });
    return false;
  }

  return true;
};

// Resolve a node key to a list item. Lexical 0.49 dropped the type parameter from $getNodeByKey,
// so the shape has to be checked rather than asserted; this keeps that check in one place.
export const $getListItemByKey = (key: string): ListItemNode | null => {
  const node = $getNodeByKey(key);
  return $isListItemNode(node) ? node : null;
};

export const findNearestListItem = (node: LexicalNode | null): ListItemNode | null => {
  let current: LexicalNode | null = node;
  while (current) {
    if ($isListItemNode(current)) {
      return current;
    }
    current = current.getParent();
  }
  return null;
};

declare const BodyItemBrand: unique symbol;
type BodyItemNode = ListItemNode & { [BodyItemBrand]: never };

/** A body: a note's Markdown source lines, held as a `block` item among its children (docs/specs/outliner/body.md). */
// Node state has no method form; like the node methods the outline helpers call, this runs inside a read or update.
// eslint-disable-next-line @lexical/rules-of-lexical
export const isBodyItem = (node: LexicalNode | null | undefined): node is BodyItemNode =>
  $isListItemNode(node) && $getState(node, markerState) === 'block';

// A list item is a content note unless it is a children-wrapper holding a nested list, or a body.
export const isWrapperItem = (node: LexicalNode | null | undefined): boolean =>
  isChildrenWrapper(node) || isBodyItem(node);

export const isContentItem = (node: LexicalNode | null | undefined): node is ListItemNode =>
  $isListItemNode(node) && !isWrapperItem(node);

/** A list's notes and bodies, in order: every item the text format reads. */
export const getChildItems = (list: ListNode): ListItemNode[] =>
  list.getChildren().filter((child: LexicalNode): child is ListItemNode => $isListItemNode(child) && !isChildrenWrapper(child));

export const getContentSiblings = (list: ListNode): ListItemNode[] => {
  const items: ListItemNode[] = [];
  for (const child of list.getChildren()) {
    if (isContentItem(child)) {
      items.push(child);
    }
  }
  return items;
};

export const getPreviousContentSibling = (item: ListItemNode): ListItemNode | null => {
  let sibling = item.getPreviousSibling();
  while (sibling) {
    if (isContentItem(sibling)) {
      return sibling;
    }
    sibling = sibling.getPreviousSibling();
  }
  return null;
};

export const getContentListItem = (item: ListItemNode): ListItemNode => {
  if (!isChildrenWrapper(item)) {
    return item;
  }

  const previous = getPreviousContentSibling(item);
  return previous ?? item;
};

export const getNodesForNote = (note: ListItemNode): LexicalNode[] => {
  const next = note.getNextSibling();
  return isChildrenWrapper(next) ? [note, next] : [note];
};

export const flattenNoteNodes = (notes: ListItemNode[]): LexicalNode[] => notes.flatMap(getNodesForNote);

export const insertAfter = (reference: LexicalNode, nodes: LexicalNode[]) => {
  if (nodes.length === 0) return;
  let ref = reference;
  for (const node of nodes) {
    const inserted = ref.insertAfter(node);
    ref = inserted;
  }
};

export const insertBefore = (reference: LexicalNode, nodes: LexicalNode[]) => {
  if (nodes.length === 0) return;
  let ref = reference;
  for (let i = nodes.length - 1; i >= 0; i--) {
    const node = nodes[i];
    if (!node) continue;
    const inserted = ref.insertBefore(node);
    ref = inserted;
  }
};

export const $getOrCreateChildList = (parentNote: ListItemNode): ListNode => {
  const parentList = parentNote.getParent();
  if (!$isListNode(parentList)) {
    throw new Error('Expected parent note to live inside a list');
  }

  const existingWrapper = parentNote.getNextSibling();
  if (isChildrenWrapper(existingWrapper)) {
    const childList = existingWrapper.getFirstChild();
    if ($isListNode(childList)) {
      return childList;
    }
    existingWrapper.remove();
  }

  const wrapper = $createListItemNode();
  const nested = $createListNode('bullet');
  wrapper.append(nested);
  parentNote.insertAfter(wrapper);
  return nested;
};

/** Removes an item, and the children-wrapper it leaves empty: Lexical drops an emptied list but not its wrapper. */
export const removeChildItem = (item: ListItemNode) => {
  const wrapper = item.getParent()?.getParent();
  item.remove();
  if ($isListItemNode(wrapper) && wrapper.isAttached() && wrapper.isEmpty()) {
    wrapper.remove();
  }
};

export const maybeRemoveEmptyWrapper = (list: ListNode) => {
  if (list.getChildrenSize() > 0) return;
  const wrapper = list.getParent();
  if (isChildrenWrapper(wrapper)) {
    wrapper.remove();
    return;
  }

  if ($isListItemNode(wrapper) && wrapper.getChildrenSize() === 0) {
    wrapper.remove();
  }
};
