//TODO review, refactor, simplify, extract common helpers
import type { ListItemNode, ListNode } from '@lexical/list';
import { $placeNotes } from '#client/editor/outline/placement';
import { $isListItemNode, $isListNode } from '@lexical/list';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import {
  $createLineBreakNode,
  $createTextNode,
  $getSelection,
  $isRangeSelection,
  $isTextNode,
  COMMAND_PRIORITY_CRITICAL,
  COMMAND_PRIORITY_LOW,
  KEY_BACKSPACE_COMMAND,
  KEY_DELETE_COMMAND,
} from 'lexical';
import type { LexicalNode, TextNode } from 'lexical';
import { DELETE_SELECTED_NOTES_COMMAND } from '#client/editor/foundation/commands';
import { useEffect, useState } from 'react';
import {
  $getOrCreateChildList,
  flattenNoteNodes,
  removeChildItem,
  getContentSiblings,
  getPreviousContentSibling,
  insertBefore,
} from '#client/editor/outline/list-structure';
import { resolveContentItemFromNode } from '#client/editor/outline/schema';
import { $resolveViewRoot } from '#client/editor/outline/view-root';
import { $selectItemEdge } from '#client/editor/outline/selection/caret';
import {
  $deleteFocusedOrSelectedNotes,
  $deleteSelectedNotes,
} from '#client/editor/outline/selection/delete-selection';
import {
  getFirstDescendantListItem,
  getNestedList,
  getNextContentSibling,
  noteHasChildren,
  getParentContentItem,
  getSubtreeTail,
  removeNoteSubtree,
  isContentDescendantOf,
} from '#client/editor/outline/selection/tree';
import { isNoteBodyEmpty } from '#client/editor/features/note-body/note-body-ops';
import { getNoteBodies, getNoteBody } from '#client/editor/outline/selection/body-region';
import { $autoExpandIfFolded, $isNoteFolded, $setNoteFolded } from '#client/editor/outline/fold-state';

const TRAILING_WHITESPACE_PATTERN = /\s$/;
const LEADING_WHITESPACE_PATTERN = /^\s/;

function getParentNote(list: ListNode): ListItemNode | null {
  const wrapper = list.getParent();
  if (!$isListItemNode(wrapper)) {
    return null;
  }

  // The parent note sits right before its children-wrapper.
  return getPreviousContentSibling(wrapper);
}

// Before `removed` is deleted in a merge, carry its bodies to `survivor`
// (docs/specs/outliner/body.md "Note merge"). When the survivor has no body they
// become its first children. Otherwise their lines join the survivor's first body
// across a line break in document order — before it when `removed` precedes the
// survivor — so merging never silently drops or reorders text; undo restores both
// notes as one step.
function $carryBodyToSurvivor(
  removed: ListItemNode,
  survivor: ListItemNode,
  removedPosition: 'before' | 'after'
): void {
  const removedBodies = getNoteBodies(removed);
  if (removedBodies.length === 0) {
    return;
  }

  const survivingBody = getNoteBody(survivor);
  if (!survivingBody) {
    const children = $getOrCreateChildList(survivor);
    const first = children.getFirstChild();
    if (first) insertBefore(first, removedBodies);
    else children.append(...removedBodies);
    return;
  }

  for (const removedBody of removedPosition === 'before' ? removedBodies.toReversed() : removedBodies) {
    if (!isNoteBodyEmpty(removedBody)) {
      const carried = removedBody.getChildren();
      const separator = isNoteBodyEmpty(survivingBody) ? [] : [$createLineBreakNode()];
      if (removedPosition === 'before') {
        survivingBody.splice(0, 0, [...carried, ...separator]);
      } else {
        survivingBody.append(...separator, ...carried);
      }
    }
    removeChildItem(removedBody);
  }
}

function getFirstChildContentItem(item: ListItemNode): ListItemNode | null {
  const nested = getNestedList(item);
  if (!nested) {
    return null;
  }

  return getFirstDescendantListItem(nested);
}

function isDescendantOf(node: LexicalNode, ancestor: LexicalNode): boolean {
  let current: LexicalNode | null = node;
  while (current) {
    if (current === ancestor) {
      return true;
    }
    current = current.getParent();
  }
  return false;
}

function isCollapsedSelectionAtEdge(
  selection: ReturnType<typeof $getSelection>,
  edge: 'start' | 'end',
  contentItem: ListItemNode
): boolean {
  if (!$isRangeSelection(selection) || !selection.isCollapsed()) {
    return false;
  }

  const anchorNode = selection.anchor.getNode();
  if ($isTextNode(anchorNode)) {
    const offset = selection.anchor.offset;
    const size = anchorNode.getTextContentSize();
    return edge === 'start' ? offset === 0 : offset === size;
  }

  return contentItem.getTextContent().length === 0;
}

interface EdgeSelectionResult {
  selection: ReturnType<typeof $getSelection>;
  contentItem: ListItemNode;
}

function $resolveCollapsedSelectionAtEdge(edge: 'start' | 'end'): EdgeSelectionResult | null {
  const selection = $getSelection();
  if (!$isRangeSelection(selection) || !selection.isCollapsed()) {
    return null;
  }

  const anchorNode = selection.anchor.getNode();
  const contentItem = resolveContentItemFromNode(anchorNode);
  if (!contentItem) {
    return null;
  }

  if (!isDescendantOf(anchorNode, contentItem)) {
    return null;
  }

  if (!isCollapsedSelectionAtEdge(selection, edge, contentItem)) {
    return null;
  }

  return { selection, contentItem };
}

function computeMergeText(left: string, right: string): { merged: string; joinOffset: number } {
  const needsSpace =
    left.length > 0 &&
    !TRAILING_WHITESPACE_PATTERN.test(left) &&
    right.length > 0 &&
    !LEADING_WHITESPACE_PATTERN.test(right);

  const joinOffset = left.length + (needsSpace ? 1 : 0);
  return { merged: `${left}${needsSpace ? ' ' : ''}${right}`, joinOffset };
}

function $setItemText(item: ListItemNode, text: string): TextNode {
  item.clear();
  const node = $createTextNode(text);
  item.append(node);
  return node;
}

function hasNoContentText(item: ListItemNode): boolean {
  return item.getTextContent().length === 0;
}

// True when the note's bodies are all empty. A non-empty body means the note
// carries content beyond its label, so it must not be removed as empty.
function $noteBodyIsEmpty(item: ListItemNode): boolean {
  return getNoteBodies(item).every(isNoteBodyEmpty);
}

function getChildContentItems(item: ListItemNode): ListItemNode[] {
  const nested = getNestedList(item);
  if (!nested) {
    return [];
  }

  return getContentSiblings(nested);
}

function $moveChildrenToTarget(
  current: ListItemNode,
  target: ListItemNode,
  mode: 'append' | 'replace'
): ListItemNode[] {
  const children = getChildContentItems(current);
  if (children.length === 0) {
    return [];
  }

  const nodesToMove = flattenNoteNodes(children);
  if (mode === 'replace') {
    insertBefore(current, nodesToMove);
  } else {
    $autoExpandIfFolded(target);
    $getOrCreateChildList(target).append(...nodesToMove);
  }
  return children;
}

function getNextNoteInDocumentOrder(item: ListItemNode): ListItemNode | null {
  const firstChild = getFirstChildContentItem(item);
  if (firstChild) {
    return firstChild;
  }

  let current: ListItemNode | null = item;
  while (current) {
    const nextSibling = getNextContentSibling(current);
    if (nextSibling) {
      return nextSibling;
    }

    const parent: LexicalNode | null = current.getParent();
    const parentList: ListNode | null = $isListNode(parent) ? parent : null;
    const parentNote: ListItemNode | null = parentList ? getParentNote(parentList) : null;
    current = parentNote;
  }

  return null;
}

function getPreviousNoteInDocumentOrder(item: ListItemNode): ListItemNode | null {
  const previousSibling = getPreviousContentSibling(item);
  if (previousSibling) {
    return getSubtreeTail(previousSibling);
  }

  const parent = item.getParent();
  const parentList = $isListNode(parent) ? parent : null;
  return parentList ? getParentNote(parentList) : null;
}

interface CaretPlan {
  target: ListItemNode;
  edge: 'start' | 'end';
}

function resolveCaretPlanAfterRemoval(item: ListItemNode): CaretPlan | null {
  const nextSibling = getNextContentSibling(item);
  if (nextSibling) {
    return { target: nextSibling, edge: 'start' };
  }

  const previousSibling = getPreviousContentSibling(item);
  if (previousSibling) {
    return { target: getSubtreeTail(previousSibling), edge: 'end' };
  }

  const parentList = item.getParent();
  const parentNote = $isListNode(parentList) ? getParentNote(parentList) : null;
  if (parentNote) {
    return { target: parentNote, edge: 'end' };
  }

  return null;
}

export function DeletionPlugin() {
  const [editor] = useLexicalComposerContext();
  const [rootElement, setRootElement] = useState<HTMLElement | null>(null);

  useEffect(() => {
    return editor.registerRootListener((nextRootElement) => {
      setRootElement(nextRootElement);
    });
  }, [editor]);

  useEffect(() => {
    if (!rootElement) {
      return;
    }

    const handleNoopBackspaceCapture = (event: KeyboardEvent) => {
      if (event.key !== 'Backspace') {
        return;
      }

      if (event.altKey || event.metaKey || event.ctrlKey) {
        return;
      }

      const shouldBlock = editor.getEditorState().read(() => {
        const edgeSelection = $resolveCollapsedSelectionAtEdge('start');
        if (!edgeSelection) {
          return false;
        }
        const { contentItem } = edgeSelection;

        const previousSibling = getPreviousContentSibling(contentItem);
        if (previousSibling) {
          return false;
        }

        const parentList = contentItem.getParent();
        const parentNote = $isListNode(parentList) ? getParentNote(parentList) : null;
        return parentNote === null;
      });

      if (!shouldBlock) {
        return;
      }

      event.preventDefault();
      event.stopImmediatePropagation();
      event.stopPropagation();
    };

    rootElement.addEventListener('keydown', handleNoopBackspaceCapture, true);
    return () => {
      rootElement.removeEventListener('keydown', handleNoopBackspaceCapture, true);
    };
  }, [editor, rootElement]);

  useEffect(() => {
    const $deleteStructuralSelection = (event: KeyboardEvent | null): boolean => {
      if (!$deleteSelectedNotes(editor)) {
        return false;
      }
      event?.preventDefault();
      event?.stopPropagation();
      return true;
    };

    const $mergeAtStartOfNote = (selection: ReturnType<typeof $getSelection>, current: ListItemNode): boolean => {
      const target = getPreviousNoteInDocumentOrder(current);
      if (!target) {
        return true;
      }

      const currentHasChildren = noteHasChildren(current);
      const targetHasChildren = noteHasChildren(target);
      const targetIsParent = getParentContentItem(current) === target;
      const targetHasOnlyCurrentChild = targetIsParent && getChildContentItems(target).length === 1;
      const shouldInheritFoldedState = currentHasChildren && (!targetHasChildren || targetHasOnlyCurrentChild);
      const inheritedFoldedState = $isNoteFolded(current);
      const currentIsEmptyLeaf = !currentHasChildren && hasNoContentText(current);
      const targetIsEmptyLeaf = !targetHasChildren && hasNoContentText(target);

      if (targetIsEmptyLeaf) {
        $carryBodyToSurvivor(target, current, 'before');
        removeNoteSubtree(target);
        $selectItemEdge(current, 'start');
        return true;
      }

      if (currentIsEmptyLeaf) {
        $carryBodyToSurvivor(current, target, 'after');
        removeNoteSubtree(current);
        $selectItemEdge(target, 'end');
        return true;
      }

      const leftText = target.getTextContent();
      const rightText = current.getTextContent();
      const { merged, joinOffset } = computeMergeText(leftText, rightText);
      const textNode = $setItemText(target, merged);
      textNode.select(joinOffset, joinOffset);

      const movedChildren = $moveChildrenToTarget(current, target, targetIsParent ? 'replace' : 'append');
      if (shouldInheritFoldedState) {
        $setNoteFolded(target, inheritedFoldedState);
      }

      $carryBodyToSurvivor(current, target, 'after');
      removeNoteSubtree(current);
      $placeNotes(movedChildren);
      if ($isRangeSelection(selection)) {
        selection.dirty = true;
      }
      return true;
    };

    const unregisterBackspace = editor.registerCommand(
      KEY_BACKSPACE_COMMAND,
      (event) => {
        if ($deleteStructuralSelection(event)) {
          return true;
        }

        const edgeSelection = $resolveCollapsedSelectionAtEdge('start');
        if (!edgeSelection) {
          return false;
        }
        const { selection, contentItem } = edgeSelection;

        event.preventDefault();
        event.stopPropagation();
        const viewRoot = $resolveViewRoot(editor);
        if (viewRoot && contentItem.getKey() === viewRoot.getKey()) {
          return true;
        }

        return $mergeAtStartOfNote(selection, contentItem);
      },
      COMMAND_PRIORITY_CRITICAL
    );

    const unregisterDelete = editor.registerCommand(
      KEY_DELETE_COMMAND,
      (event) => {
        if ($deleteStructuralSelection(event)) {
          return true;
        }

        const edgeSelection = $resolveCollapsedSelectionAtEdge('end');
        if (!edgeSelection) {
          return false;
        }
        const { selection, contentItem } = edgeSelection;

        event.preventDefault();
        event.stopPropagation();
        const viewRoot = $resolveViewRoot(editor);
        const nextNote = getNextNoteInDocumentOrder(contentItem);
        const nextNoteOutsideViewRoot =
          viewRoot !== null && nextNote !== null && !isContentDescendantOf(nextNote, viewRoot);

        const currentHasChildren = noteHasChildren(contentItem);
        // A note that owns a non-empty body is not a removable empty leaf: the
        // Delete fast path removes the whole subtree (body-wrapper included)
        // without carrying the body, so treating it as empty would lose the body
        // text. Fall through to the merge path, which carries the body over.
        const currentIsEmptyLeaf =
          !currentHasChildren && hasNoContentText(contentItem) && $noteBodyIsEmpty(contentItem);

        if (currentIsEmptyLeaf) {
          if (viewRoot && contentItem.getKey() === viewRoot.getKey() && (!nextNote || nextNoteOutsideViewRoot)) {
            return true;
          }

          const previousNote = getPreviousNoteInDocumentOrder(contentItem);
          if (!previousNote && !nextNote) {
            $selectItemEdge(contentItem, 'end');
            return true;
          }

          const caretPlan = resolveCaretPlanAfterRemoval(contentItem);
          removeNoteSubtree(contentItem);
          if (caretPlan) {
            $selectItemEdge(caretPlan.target, caretPlan.edge);
          }
          return true;
        }

        if (!nextNote) {
          return true;
        }
        if (nextNoteOutsideViewRoot) {
          return true;
        }

        if (currentHasChildren && noteHasChildren(nextNote)) {
          return true;
        }

        return $mergeAtStartOfNote(selection, nextNote);
      },
      COMMAND_PRIORITY_CRITICAL
    );

    const unregisterDeleteCommand = editor.registerCommand(
      DELETE_SELECTED_NOTES_COMMAND,
      () => $deleteFocusedOrSelectedNotes(editor),
      COMMAND_PRIORITY_LOW
    );

    return () => {
      unregisterBackspace();
      unregisterDelete();
      unregisterDeleteCommand();
    };
  }, [editor]);

  return null;
}
