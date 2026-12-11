import type { ListItemNode } from '@lexical/list';
import type { EditorState, LexicalEditor } from 'lexical';
import { $readTree } from '../../../../headless/outline-tree/read';
import { ZOOM_TO_NOTE_COMMAND } from '#client/editor/foundation/commands';
import { $resolveContentNoteFromDOMNode } from '#client/editor/outline/note-context';
import { $getListItemByKey } from '#client/editor/outline/list-structure';
import { $requireContentItemNoteId } from '#client/editor/outline/schema';
import { $canDropRange, $dropRange } from '#client/editor/outline/note-ops';
import type { Place } from '#client/editor/outline/note-ops';
import { $resolveStructuralHeadsFromRange } from '#client/editor/outline/selection/range';
import { resolveContiguousSiblingRangeBetween } from '#client/editor/outline/selection/sibling-run';
import { getParentContentItem, getSubtreeItems, isContentDescendantOf } from '#client/editor/outline/selection/tree';
import { getViewRoot } from '#client/editor/outline/view-root';
import { $readDropGaps, findDropSlot } from './drop-placement';

function $pickup(editor: LexicalEditor, row: HTMLElement) {
  const note = $resolveContentNoteFromDOMNode(row);
  if (!note || note.getKey() === getViewRoot(editor)) return null;
  const selection = editor.selection.get();
  const selected = selection?.kind === 'structural' && selection.range ? $resolveStructuralHeadsFromRange(selection.range) : [];
  const selectedRange = selected.some(head => isContentDescendantOf(note, head));
  const heads = selectedRange ? selected : [note];
  return {
    key: note.getKey(), id: $requireContentItemNoteId(note), view: getViewRoot(editor), selectedRange,
    heads: heads.map(head => head.getKey()), parent: getParentContentItem(heads[0]!)?.getKey(),
  };
}

type Pickup = NonNullable<ReturnType<typeof $pickup>>;
function $currentRange(source: Pickup): ListItemNode[] | null {
  const first = $getListItemByKey(source.heads[0]!);
  const last = $getListItemByKey(source.heads.at(-1)!);
  if (!first || !last || getParentContentItem(first)?.getKey() !== source.parent) return null;
  if (source.view) {
    const boundary = $getListItemByKey(source.view);
    if (!boundary || first.is(boundary) || !isContentDescendantOf(first, boundary)) return null;
  }
  const range = resolveContiguousSiblingRangeBetween(first, last);
  return range?.length === source.heads.length && range.every((item, i) => item.getKey() === source.heads[i]) ? range : null;
}

function $dragLabel(range: ListItemNode[]): string {
  if (range.length > 1) return `${range.length} selected notes`;
  const head = range[0]!;
  const label = head.getTextContent() || 'Empty note';
  const descendants = getSubtreeItems(head).length - 1;
  if (descendants === 0) return label;
  return `${label} · ${descendants} ${descendants === 1 ? 'descendant' : 'descendants'}`;
}

function samePlace(a: Place | undefined, b: Place | undefined) {
  return a?.parent?.getKey() === b?.parent?.getKey() && a?.sibling?.getKey() === b?.sibling?.getKey() && a?.position === b?.position;
}

function scrollHost(root: HTMLElement): HTMLElement {
  for (let el: HTMLElement | null = root; el; el = el.parentElement) {
    if (el.scrollHeight > el.clientHeight && /auto|scroll/.test(getComputedStyle(el).overflowY)) return el;
  }
  return document.documentElement;
}

/** One primary-pointer press. Its listeners and presentation live only until release or cancellation. */
export function beginBulletPress(editor: LexicalEditor, root: HTMLElement, row: HTMLElement, down: PointerEvent, done: () => void) {
  const source = editor.read(() => $pickup(editor, row));
  if (!source) return null;
  down.preventDefault();
  root.setPointerCapture(down.pointerId);
  return trackPress(editor, root, row, down, source, done);
}

function trackPress(editor: LexicalEditor, root: HTMLElement, row: HTMLElement, down: PointerEvent, source: Pickup, done: () => void) {
  const doc = root.ownerDocument;
  const events = new AbortController();
  const options = { capture: true, signal: events.signal };
  const revealed = new Set<string>();
  const marked = new Set<HTMLElement>();
  const line = doc.createElement('div');
  line.className = 'note-drop-line';
  const ghost = doc.createElement('div');
  ghost.className = 'note-drag-preview';
  ghost.setAttribute('role', 'status');
  const caption = doc.createElement('span');
  const destination = doc.createElement('span');
  destination.className = 'note-drag-announcement';
  ghost.append(caption, destination);
  let active = false;
  let x = down.clientX;
  let y = down.clientY;
  let frame = 0;
  let timer = 0;
  let waiting: string | undefined;
  let holdScroll = false;
  let gaps: ReturnType<typeof $readDropGaps> = [];
  let snapshot: EditorState | null = null;
  let base: ReturnType<typeof $readTree>;
  let checked: Place | undefined;
  let valid = false;
  let landing: Place | undefined;
  const host = scrollHost(root);
  const unregisterEditable = editor.registerEditableListener(editable => { if (!editable) cancel(); });
  const unregisterUpdate = editor.registerUpdateListener(({ dirtyElements, dirtyLeaves }) => {
    if (!active || !(dirtyElements.size || dirtyLeaves.size)) return;
    const expected = landing;
    preview();
    if (expected && !samePlace(expected, landing)) cancel();
  });

  function cancel() {
    unregisterUpdate();
    unregisterEditable();
    events.abort();
    clearTimeout(timer);
    cancelAnimationFrame(frame);
    for (const el of marked) {
      delete el.dataset.dragHead;
      delete el.dataset.dragRevealed;
    }
    delete root.dataset.noteDragSource;
    line.remove();
    ghost.remove();
    done();
  }
  function preview() {
    const current = editor.getEditorState();
    if (snapshot !== current) {
      current.read(() => {
        base = $readTree();
        gaps = $readDropGaps(editor, revealed);
      });
      snapshot = current;
      checked = undefined;
    }
    const under = doc.elementFromPoint(x, y);
    const target = under && root.contains(under) && !under.closest('[data-zoom-root="true"]') ? findDropSlot(gaps, x, y) : null;
    const slot = target?.slot;
    const foldedParent = slot?.folded ? slot.parent : null;
    const fold = foldedParent && current.read(() => source.heads.every(key => {
      const head = $getListItemByKey(key);
      return head && !isContentDescendantOf(foldedParent, head);
    })) ? foldedParent.getKey() : undefined;
    if (waiting !== fold) {
      clearTimeout(timer);
      waiting = fold;
      if (fold) timer = window.setTimeout(() => {
        const element = editor.getElementByKey(fold);
        if (!element) return;
        revealed.add(fold);
        marked.add(element);
        element.dataset.dragRevealed = 'true';
        holdScroll = true;
        snapshot = null;
        preview();
      }, 450);
    }
    if (slot !== checked) {
      checked = slot;
      valid = Boolean(slot && !slot.folded && current.read(() => {
        const range = $currentRange(source);
        return range !== null && $canDropRange(base, range, slot);
      }));
    }
    landing = valid && getViewRoot(editor) === source.view ? slot : undefined;
    line.hidden = !landing;
    if (target && landing) {
      line.style.left = `${target.left}px`;
      line.style.top = `${target.top}px`;
      line.style.width = `${Math.max(0, root.getBoundingClientRect().right - target.left)}px`;
    }
    const place = landing;
    const announcement = place ? current.read(() => {
      const parent = place.parent ? place.parent.getTextContent() || 'Empty note' : 'Document';
      const beside = place.sibling?.getTextContent() || 'Empty note';
      const position = place.sibling ? `${place.position === 'before' ? 'Before' : 'After'} ${beside}` : 'First child';
      return ` → ${position} · ${parent}`;
    }) : fold ? ' · Hold to reveal children' : '';
    if (destination.textContent !== announcement) destination.textContent = announcement;
    ghost.style.left = `${Math.max(0, Math.min(x + 12, window.innerWidth - ghost.offsetWidth))}px`;
    ghost.style.top = `${y + 40 < window.innerHeight ? y + 14 : y - ghost.offsetHeight - 8}px`;
  }
  function scroll() {
    const rect = host === doc.documentElement ? { top: 0, bottom: window.innerHeight } : host.getBoundingClientRect();
    const bounds = root.getBoundingClientRect();
    if (!waiting && !holdScroll && x >= bounds.left && x <= bounds.right && y >= rect.top && y <= rect.bottom) {
      const by = y < rect.top + 28 ? -8 : y > rect.bottom - 28 ? 8 : 0;
      if (by) host.scrollTop += by;
    }
    frame = requestAnimationFrame(scroll);
  }
  function move(event: PointerEvent) {
    if (event.pointerId !== down.pointerId) return;
    if (event.clientX !== x || event.clientY !== y) holdScroll = false;
    x = event.clientX;
    y = event.clientY;
    if (!active) {
      if (Math.hypot(x - down.clientX, y - down.clientY) < 6) return;
      if (!editor.isEditable()) {
        cancel();
        return;
      }
      const label = editor.read(() => {
        const range = $currentRange(source);
        return range && $dragLabel(range);
      });
      if (label === null) {
        cancel();
        return;
      }
      caption.textContent = label;
      active = true;
      root.dataset.noteDragSource = source.key;
      for (const key of source.heads) {
        const el = editor.getElementByKey(key);
        if (el) {
          marked.add(el);
          el.dataset.dragHead = 'true';
        }
      }
      root.parentElement!.append(line, ghost);
      frame = requestAnimationFrame(scroll);
    }
    if (editor.isEditable()) preview();
    event.preventDefault();
  }
  function up(event: PointerEvent) {
    if (event.pointerId !== down.pointerId) return;
    const expected = landing;
    if (active && editor.isEditable()) {
      x = event.clientX;
      y = event.clientY;
      preview();
    }
    const place = landing;
    const tap = !active && Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) < 6 && row.contains(doc.elementFromPoint(event.clientX, event.clientY));
    cancel();
    if (tap) {
      editor.dispatchCommand(ZOOM_TO_NOTE_COMMAND, { noteId: source.id });
    } else if (place && samePlace(expected, place) && editor.isEditable()) {
      editor.update(() => {
        if (getViewRoot(editor) !== source.view) return;
        const range = $currentRange(source);
        if (range) $dropRange(editor, range, place, source.view, source.selectedRange);
      });
    }
  }

  doc.addEventListener('pointermove', move, options);
  doc.addEventListener('pointerup', up, options);
  doc.addEventListener('pointercancel', e => { if (e.pointerId === down.pointerId) cancel(); }, options);
  root.addEventListener('lostpointercapture', e => { if (e.pointerId === down.pointerId) cancel(); }, options);
  doc.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancel(); } }, options);
  doc.addEventListener('scroll', () => { if (active && editor.isEditable()) preview(); }, options);
  // Only a press that began on a marker owns touch panning. Text and the rest of the gutter retain native scrolling.
  root.addEventListener('touchstart', event => event.preventDefault(), { ...options, passive: false });
  window.addEventListener('blur', cancel, options);
  return cancel;
}
