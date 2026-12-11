import { ListItemNode } from '@lexical/list';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { isAnyPopupActive } from '#client/editor/triggers/active-popup';
import {
  $getSelection,
  $isLineBreakNode,
  $isRangeSelection,
  COMMAND_PRIORITY_CRITICAL,
  COMMAND_PRIORITY_HIGH,
  KEY_ARROW_DOWN_COMMAND,
  KEY_ARROW_LEFT_COMMAND,
  KEY_ARROW_RIGHT_COMMAND,
  KEY_ARROW_UP_COMMAND,
  KEY_BACKSPACE_COMMAND,
  KEY_DELETE_COMMAND,
  KEY_ENTER_COMMAND,
  KEY_ESCAPE_COMMAND,
  SELECT_ALL_COMMAND,
  TextNode,
  mergeRegister,
} from 'lexical';
import type { LexicalEditor, Point } from 'lexical';
import { useEffect } from 'react';

import { $createBodySourceNode, linesOf, sourceLines } from '#client/editor/outline/body-source-node';
import { isBodyItem } from '#client/editor/outline/list-structure';
import { $requireRootContentList, resolveContentItemFromNode } from '#client/editor/outline/schema';
import { $focusFirstNote } from '#client/editor/outline/selection/split-content-item';
import { getFirstDescendantListItem } from '#client/editor/outline/selection/tree';
import { FOCUS_DOCUMENT_TITLE_COMMAND } from '#client/editor/foundation/commands';
import { isShiftPressed, stopKeyboardEvent } from '#client/editor/foundation/keyboard-event';
import { $resolveViewRoot } from '#client/editor/outline/view-root';
import {
  $addNoteBody,
  $joinBodies,
  $removeNoteBody,
  $skipBodyForNav,
  isNoteBodyEmpty,
} from './note-body-ops';
import { $getNoteBodyFromNode, $getNoteForBody, $getSelectionBody, $isFrontMatter } from '#client/editor/outline/selection/body-region';
import { $isCaretOnElementEdgeVisualLine } from '#client/editor/outline/selection/visual-line';
import './note-body.css';

/**
 * True when `point` sits at the body's leading or trailing edge — the boundaries
 * where a delete or selection extension would otherwise reach into the
 * surrounding notes.
 */
function $pointAtBodyEdge(body: ListItemNode, point: Point, edge: 'leading' | 'trailing'): boolean {
  const node = point.getNode();
  if (edge === 'leading') {
    // An element point on the body itself at offset 0 is the leading edge (e.g.
    // an empty body, or a leading blank line where the caret sits on the body).
    if (node === body) {
      return point.offset === 0;
    }
    const first = body.getFirstDescendant();
    return first !== null && node === first && point.offset === 0;
  }
  // A trailing blank line leaves the caret on the body element at its last child
  // offset rather than on a text descendant, so treat that as the trailing edge.
  if (node === body) {
    return point.offset === body.getChildrenSize();
  }
  const last = body.getLastDescendant();
  return last !== null && node === last && point.offset === last.getTextContentSize();
}

/**
 * True when `point` sits on the body's first (`leading`) or last (`trailing`)
 * visual line — no line break separates the point from that boundary. A vertical
 * move off the edge line leaves the body, so a shifted vertical arrow there must
 * be blocked, not only at the exact text edge (a single-line body has no
 * interior line, so any Shift+Down/Up would otherwise escape). Lines are split by
 * line break nodes that are direct children of the body.
 */
function $pointOnBodyEdgeLine(body: ListItemNode, point: Point, edge: 'leading' | 'trailing'): boolean {
  const node = point.getNode();
  if (node !== body && !body.isParentOf(node)) {
    return false;
  }
  // Line breaks are direct children of the body. Locate the point's position by
  // the index of its top-level child (the body child that is, or contains, the
  // point's node); a point directly on the body uses its own offset.
  const children = body.getChildren();
  const pointChildIndex =
    node === body ? point.offset : children.findIndex((child) => child === node || child.isParentOf(node));
  for (const [index, child] of children.entries()) {
    if (!$isLineBreakNode(child)) {
      continue;
    }
    // A line break after the point's position means it is not on the last line;
    // one before means it is not on the first line.
    if (edge === 'trailing' && index >= pointChildIndex) {
      return false;
    }
    if (edge === 'leading' && index < pointChildIndex) {
      return false;
    }
  }
  return true;
}

/** True when a collapsed caret sits at the body's leading/trailing edge. */
function $isCaretAtBodyEdge(body: ListItemNode, direction: 'backward' | 'forward'): boolean {
  const selection = $getSelection();
  if (!$isRangeSelection(selection) || !selection.isCollapsed()) {
    return false;
  }
  return $pointAtBodyEdge(body, selection.anchor, direction === 'backward' ? 'leading' : 'trailing');
}

type ArrowDirection = 'up' | 'down' | 'left' | 'right';

function $isOnBodyEdgeLine(editor: LexicalEditor, body: ListItemNode, point: Point, edge: 'leading' | 'trailing'): boolean {
  const bodyElement = editor.getElementByKey(body.getKey());
  const onVisualLine = bodyElement === null ? null : $isCaretOnElementEdgeVisualLine(editor, bodyElement, edge);
  return onVisualLine ?? $pointOnBodyEdgeLine(body, point, edge);
}

/**
 * Handle a Shift+Arrow whose focus is inside a body. A body is a self-contained
 * selection world, so the selection must never extend out of it, and a vertical
 * Shift+Arrow must not fall through to the note-range ladder (which
 * `SelectionPlugin` drives off Shift+Up/Down). Returns true when the event was
 * handled (blocked at the edge, or delegated within the body), false to let
 * native handling run (horizontal arrows away from the edge).
 *
 * - Horizontal (`left`/`right`): block only at the exact text edge; otherwise
 *   native character extension runs (the ladder ignores horizontal arrows).
 * - Vertical (`up`/`down`): the ladder would hijack it, so always consume.
 *   Block on the body's edge *visual* line (soft wrap included); on an interior
 *   line, leave native selection uncancelled while stopping the ladder.
 */
function $handleBodyShiftArrow(editor: LexicalEditor, direction: ArrowDirection, event: KeyboardEvent): boolean {
  const selection = $getSelection();
  if (!$isRangeSelection(selection)) {
    return false;
  }
  const body = $getNoteBodyFromNode(selection.focus.getNode());
  if (!body) {
    return false;
  }
  const edge = direction === 'left' || direction === 'up' ? 'leading' : 'trailing';

  if (direction === 'left' || direction === 'right') {
    return $pointAtBodyEdge(body, selection.focus, edge) ? stopKeyboardEvent(event) : false;
  }

  // Vertical: block on the edge visual line; otherwise allow native selection.
  if ($isOnBodyEdgeLine(editor, body, selection.focus, edge)) stopKeyboardEvent(event);
  return true;
}

// Text typed on a source line, as inside a code fence, is that source's text.
function $keepSourceLineText(node: TextNode): void {
  const body = node.getParent();
  if (node.getType() !== 'text' || !isBodyItem(body)) {
    return;
  }
  const lines = linesOf(body.getChildren());
  if (!sourceLines(lines)[lines.findIndex((line) => line.includes(node))]) {
    return;
  }
  const source = $createBodySourceNode(node.getTextContent());
  const selection = $getSelection();
  const points = $isRangeSelection(selection) ? [selection.anchor, selection.focus].filter((point) => point.key === node.getKey()) : [];
  node.replace(source);
  for (const point of points) point.set(source.getKey(), point.offset, 'text');
}

// A file reads the Markdown between notes as one body, except a document's front matter.
function $joinNextBody(item: ListItemNode): void {
  if (!isBodyItem(item)) return;
  const next = item.getNextSibling();
  if (isBodyItem(next) && !$isFrontMatter(item)) $joinBodies(item, [item, next]);
}

function $isLastBodyOfNotelessDocument(body: ListItemNode): boolean {
  const list = $requireRootContentList();
  return body.getParent() === list && body.getNextSibling() === null && getFirstDescendantListItem(list) === null;
}

/** The note body containing the current caret/selection, or null. */
function $getActiveNoteBody(): ListItemNode | null {
  const selection = $getSelection();
  return $isRangeSelection(selection) ? $getSelectionBody(selection) : null;
}

export function NoteBodyPlugin() {
  const [editor] = useLexicalComposerContext();

  useEffect(() => {
    // A body before the first note belongs to the document, whose title is its owner's text.
    const $leaveBody = (body: ListItemNode): boolean => {
      const note = $getNoteForBody(body);
      if (!note) return editor.dispatchCommand(FOCUS_DOCUMENT_TITLE_COMMAND, undefined);
      note.selectEnd();
      return true;
    };

    const $onArrow = (direction: ArrowDirection, event: KeyboardEvent | null): boolean => {
      // Shift+Arrow: a body owns its selection world, so block extension out of
      // it at the boundary (other modifiers fall through).
      if (event?.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey) {
        return $handleBodyShiftArrow(editor, direction, event);
      }
      // Other modified arrows are handled elsewhere.
      if (event && (event.altKey || event.metaKey || event.ctrlKey)) {
        return false;
      }
      // Defer Up/Down to an open editor popup so it drives them rather than
      // redirecting the caret past an adjacent body — the body-skip would
      // otherwise consume the key and close the popup (its arrow handlers run at
      // the same priority but mount after this plugin). Keyed off the shared
      // active-popup signal, not popup DOM markup. Pickers ignore Left/Right, so
      // those still run the body-skip below.
      if ((direction === 'up' || direction === 'down') && isAnyPopupActive(editor)) {
        return false;
      }
      // Plain arrows: inside a body the caret leaves freely (native), except Down
      // off a noteless document's last body, which has nowhere to go; only skip
      // when entering from outside, so an arrow never lands in a body.
      const body = $getActiveNoteBody();
      if (body) {
        if (direction !== 'down' || !$isLastBodyOfNotelessDocument(body)) return false;
        const selection = $getSelection();
        if (!$isRangeSelection(selection) || !selection.isCollapsed()) return false;
        if (!$isOnBodyEdgeLine(editor, body, selection.focus, 'trailing')) return false;
        $focusFirstNote($requireRootContentList());
        return stopKeyboardEvent(event);
      }
      const viewRoot = $resolveViewRoot(editor);
      return $skipBodyForNav(editor, direction, viewRoot) ? stopKeyboardEvent(event) : false;
    };

    return mergeRegister(
      editor.registerNodeTransform(TextNode, $keepSourceLineText),
      editor.registerNodeTransform(ListItemNode, $joinNextBody),
      editor.registerCommand(
        KEY_ARROW_UP_COMMAND,
        (event) => $onArrow('up', event),
        COMMAND_PRIORITY_CRITICAL
      ),
      editor.registerCommand(
        KEY_ARROW_DOWN_COMMAND,
        (event) => $onArrow('down', event),
        COMMAND_PRIORITY_CRITICAL
      ),
      editor.registerCommand(
        KEY_ARROW_LEFT_COMMAND,
        (event) => $onArrow('left', event),
        COMMAND_PRIORITY_CRITICAL
      ),
      editor.registerCommand(
        KEY_ARROW_RIGHT_COMMAND,
        (event) => $onArrow('right', event),
        COMMAND_PRIORITY_CRITICAL
      ),
      // Enter inside a body inserts a line break (the body is multi-line);
      // Shift+Enter on a note adds or focuses its body, and inside a body leaves
      // it. Registered at HIGH (not CRITICAL) so an open typeahead — e.g. the `@`
      // link picker — confirms its option on Enter first, matching how note
      // insertion defers to the picker.
      editor.registerCommand(
        KEY_ENTER_COMMAND,
        (event) => {
          const selection = $getSelection();
          if (!$isRangeSelection(selection)) {
            return false;
          }

          const shift = event !== null && isShiftPressed(event);
          const body = $getActiveNoteBody();
          if (body) {
            if (!(shift && $leaveBody(body))) selection.insertLineBreak();
            return stopKeyboardEvent(event);
          }

          if (!shift) {
            return false;
          }
          const contentItem = resolveContentItemFromNode(selection.anchor.getNode());
          if (!contentItem) {
            return false;
          }
          $addNoteBody(contentItem);
          return stopKeyboardEvent(event);
        },
        COMMAND_PRIORITY_HIGH
      ),
      // Escape inside a body returns the caret to the end of its owning note, or
      // to the title for a document's own body — the deliberate way out, since
      // arrows only leave across a boundary and a body is otherwise reachable
      // only by gesture or click. Registered at HIGH so a structural collapse
      // (CRITICAL) still wins when one is pending.
      editor.registerCommand(
        KEY_ESCAPE_COMMAND,
        (event) => {
          const body = $getActiveNoteBody();
          if (!body || !$leaveBody(body)) {
            return false;
          }
          return stopKeyboardEvent(event);
        },
        COMMAND_PRIORITY_HIGH
      ),
      // Cmd/Ctrl+A inside a body selects the body's text only; never the ladder.
      editor.registerCommand(
        SELECT_ALL_COMMAND,
        (event) => {
          const body = $getActiveNoteBody();
          if (!body) {
            return false;
          }
          body.select(0, body.getChildrenSize());
          return stopKeyboardEvent(event);
        },
        COMMAND_PRIORITY_CRITICAL
      ),
      // Deletion: removing all text from a body deletes the body. Backspace or
      // Delete on an already-empty body removes it and returns to the note.
      editor.registerCommand(
        KEY_BACKSPACE_COMMAND,
        (event) => $handleBodyDelete('backward', event),
        COMMAND_PRIORITY_CRITICAL
      ),
      editor.registerCommand(
        KEY_DELETE_COMMAND,
        (event) => $handleBodyDelete('forward', event),
        COMMAND_PRIORITY_CRITICAL
      )
    );
  }, [editor]);

  return null;
}

function $handleBodyDelete(direction: 'backward' | 'forward', event: KeyboardEvent | null): boolean {
  const body = $getActiveNoteBody();
  if (!body) {
    return false;
  }
  if (isNoteBodyEmpty(body)) {
    $removeNoteBody(body);
    return stopKeyboardEvent(event);
  }

  const selection = $getSelection();
  if ($isRangeSelection(selection) && !selection.isCollapsed()) {
    // Select-all (or any full-text range) + delete: if the whole body text is
    // selected, removing it empties the body; drop the body in one step.
    const selectedLength = selection.getTextContent().length;
    if (selectedLength >= body.getTextContentSize() && selectedLength > 0) {
      $removeNoteBody(body);
      return stopKeyboardEvent(event);
    }
    return false;
  }

  // Collapsed caret at a body boundary is a no-op: a body never merges into the
  // surrounding notes (Backspace at the start / Delete at the end). Otherwise let
  // the default delete edit the body text in place.
  return $isCaretAtBodyEdge(body, direction) ? stopKeyboardEvent(event) : false;
}
