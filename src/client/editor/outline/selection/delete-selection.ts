import type { ListItemNode } from '@lexical/list';
import { $placeNotes } from '../placement';
import { $createListItemNode } from '@lexical/list';
import type { LexicalEditor } from 'lexical';
import {
  $createParagraphNode,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  $isTextNode,
} from 'lexical';
import { $resolveViewRoot } from '#client/editor/outline/view-root';
import { $normalizeOutlineRoot } from '#client/editor/outline/normalization';
import type { OutlineSelectionRange } from '#client/editor/outline/selection/model';
import {
  $requireRootContentList,
  $resolveRootContentList,
  resolveContentItemFromNode,
} from '#client/editor/outline/schema';
import { $resolveSelectedNoteRange } from './selected-note-range';
import { $selectItemEdge } from './caret';
import { $resolveStructuralDeletionTargets, applyStructuralDeletionTargets } from './deletion';
import { getFirstDescendantListItem } from './tree';

interface ResolvedDeletion {
  targets: NonNullable<ReturnType<typeof $resolveStructuralDeletionTargets>>;
  selection: ReturnType<typeof $getSelection>;
  viewRoot: ListItemNode | null;
}

// Deletion targets for a resolved note range, plus the selection and view root
// the caret placement needs. Null when nothing is deletable. Non-mutating.
function $resolveDeletionForRange(
  editor: LexicalEditor,
  range: OutlineSelectionRange | null
): ResolvedDeletion | null {
  if (!range) {
    return null;
  }
  const selection = $getSelection();
  const viewRoot = $resolveViewRoot(editor);
  const targets = $resolveStructuralDeletionTargets(range, selection, viewRoot);
  if (!targets) {
    return null;
  }
  // The current zoom root supplies no delete target: removing it would destroy
  // the view the user is inside (docs/specs/outliner/mobile-toolbar.md). Reject
  // it here so availability and application agree — otherwise the toolbar
  // reports Delete as enabled and then acts on the root.
  if (viewRoot && targets.heads.some((head) => head.is(viewRoot))) {
    return null;
  }
  return { targets, selection, viewRoot };
}

// Keyboard Backspace/Delete path: only a note range removes
// whole notes here; a caret is handled by the plugin's merge logic instead.
function $resolveStructuralDeletion(editor: LexicalEditor): ResolvedDeletion | null {
  if (!editor.selection.isStructural()) {
    return null;
  }
  return $resolveDeletionForRange(editor, editor.selection.get()?.range ?? null);
}

// Toolbar "delete this note" path: the focused note for a caret, or every note
// in a note range. Removing a whole note (with its subtree) is
// distinct from caret-mode Backspace/Delete, which merges.
function $resolveSelectedNotesDeletion(editor: LexicalEditor): ResolvedDeletion | null {
  return $resolveDeletionForRange(editor, $resolveSelectedNoteRange(editor));
}

/**
 * Delete the notes in the editor's current note range and place the caret.
 * Returns false (no mutation) when there is no deletable note range — the
 * keyboard path's caret handling lives in DeletionPlugin.
 */
export function $deleteSelectedNotes(editor: LexicalEditor): boolean {
  return $applyResolvedDeletion($resolveStructuralDeletion(editor));
}

/**
 * Delete a resolved note range and apply the structural deletion focus order.
 * Clipboard cut uses the same semantic deletion as Backspace/Delete even
 * when the native Lexical range only partially covers a note representation.
 */
export function $deleteNotesInRange(editor: LexicalEditor, range: OutlineSelectionRange): boolean {
  return $applyResolvedDeletion($resolveDeletionForRange(editor, range));
}

/**
 * Whether the mobile toolbar's delete can remove a note: true for a caret in a
 * note or a note range. Non-mutating.
 */
export function $canDeleteFocusedOrSelectedNotes(editor: LexicalEditor): boolean {
  return $resolveSelectedNotesDeletion(editor) !== null;
}

/**
 * Mobile toolbar "delete this note": remove the focused note (for a caret) or
 * every note in a note range, with its subtree, then place the caret.
 * Returns false (no mutation) when nothing is deletable.
 */
export function $deleteFocusedOrSelectedNotes(editor: LexicalEditor): boolean {
  return $applyResolvedDeletion($resolveSelectedNotesDeletion(editor));
}

function $applyResolvedDeletion(resolved: ResolvedDeletion | null): boolean {
  if (!resolved) {
    return false;
  }
  const { targets: structuralTargets, selection, viewRoot } = resolved;

  applyStructuralDeletionTargets(structuralTargets);

  let caretApplied = false;
  if (structuralTargets.caretPlan) {
    caretApplied = $selectItemEdge(structuralTargets.caretPlan.target, structuralTargets.caretPlan.edge);
  }

  if (!caretApplied && viewRoot && viewRoot.isAttached()) {
    caretApplied = $selectItemEdge(viewRoot, 'start');
  }

  if (!caretApplied) {
    let rootList = $resolveRootContentList();
    if (!rootList) {
      $normalizeOutlineRoot($getRoot());
      rootList = $requireRootContentList();
    }

    const firstItem = getFirstDescendantListItem(rootList);
    let targetItem: ListItemNode;

    if (firstItem) {
      targetItem = firstItem;
    } else {
      const listItem = $createListItemNode();
      listItem.append($createParagraphNode());
      rootList.append(listItem);
      $placeNotes([listItem]);
      targetItem = listItem;
    }

    caretApplied = $selectItemEdge(targetItem, 'start');
  }

  if (!caretApplied && $isRangeSelection(selection)) {
    const anchorNode = selection.anchor.getNode();
    if ($isTextNode(anchorNode)) {
      selection.setTextNodeRange(anchorNode, selection.anchor.offset, anchorNode, selection.anchor.offset);
    } else {
      const contentItem = resolveContentItemFromNode(anchorNode);
      if (contentItem) {
        $selectItemEdge(contentItem, 'start');
      }
    }
  }

  return true;
}
