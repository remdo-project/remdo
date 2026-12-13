import type { ListItemNode } from '@lexical/list';
import type { EditorState, LexicalEditor } from 'lexical';
import { $readTree } from '../../../../headless/outline-tree/read';
import { ZOOM_TO_NOTE_COMMAND } from '#client/editor/foundation/commands';
import { $resolveContentNoteFromDOMNode } from '#client/editor/outline/note-context';
import { $getListItemByKey } from '#client/editor/outline/list-structure';
import { $requireContentItemNoteId } from '#client/editor/outline/schema';
import { $canDropRange, $dropRange, resolveRange } from '#client/editor/outline/note-ops';
import type { Place } from '#client/editor/outline/note-ops';
import { $resolveStructuralHeadsFromRange } from '#client/editor/outline/selection/range';
import { getParentContentItem, getSubtreeItems, isContentDescendantOf } from '#client/editor/outline/selection/tree';
import { getViewRoot } from '#client/editor/outline/view-root';
import { $readDropGaps, findDropSlot } from './drop-placement';
import type { Slot } from './drop-placement';

function $pickup(editor: LexicalEditor, row: HTMLElement) {
  const note = $resolveContentNoteFromDOMNode(row);
  const view = getViewRoot(editor);
  if (!note || note.getKey() === view) return null;
  const selection = editor.selection.get();
  const selected = selection?.kind === 'structural' && selection.range ? $resolveStructuralHeadsFromRange(selection.range) : [];
  const selectedRange = selected.some(head => isContentDescendantOf(note, head));
  const heads = selectedRange ? selected : [note];
  return {
    key: note.getKey(), id: $requireContentItemNoteId(note), view, selectedRange,
    heads: heads.map(head => head.getKey()), parent: getParentContentItem(heads[0]!)?.getKey(),
  };
}

type Pickup = NonNullable<ReturnType<typeof $pickup>>;
function $currentRange(source: Pickup): ListItemNode[] | null {
  const heads = source.heads.map(key => $getListItemByKey(key)).filter(head => head !== null);
  const boundary = source.view ? $getListItemByKey(source.view) : null;
  if (heads.length !== source.heads.length || (source.view && !boundary) || heads[0]!.is(boundary)) return null;
  if (getParentContentItem(heads[0]!)?.getKey() !== source.parent) return null;
  return resolveRange(heads, boundary);
}

const $noteLabel = (note: ListItemNode) => note.getTextContent() || 'Empty note';

function $dragLabel(range: ListItemNode[]): string {
  if (range.length > 1) return `${range.length} selected notes`;
  const head = range[0]!;
  const descendants = getSubtreeItems(head).length - 1;
  if (descendants === 0) return $noteLabel(head);
  return `${$noteLabel(head)} · ${descendants} ${descendants === 1 ? 'descendant' : 'descendants'}`;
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

interface Layout {
  state: EditorState;
  base: ReturnType<typeof $readTree>;
  gaps: ReturnType<typeof $readDropGaps>;
  valid: Map<Slot, boolean>;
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
  let layout: Layout | null = null;
  let landing: Place | undefined;
  const host = scrollHost(root);
  const nearDown = (px: number, py: number) => Math.hypot(px - down.clientX, py - down.clientY) < 6;
  const own = (event: PointerEvent) => event.pointerId === down.pointerId;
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
    if (root.hasPointerCapture(down.pointerId)) root.releasePointerCapture(down.pointerId);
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
  function reveal(key: string) {
    const element = editor.getElementByKey(key);
    if (!element) return;
    revealed.add(key);
    marked.add(element);
    element.dataset.dragRevealed = 'true';
    holdScroll = true;
    layout = null;
    preview();
  }
  function preview() {
    const current = editor.getEditorState();
    if (layout?.state !== current) {
      layout = current.read(() => ({ state: current, base: $readTree(), gaps: $readDropGaps(editor, revealed), valid: new Map() }));
    }
    const { base, gaps, valid } = layout;
    const under = doc.elementFromPoint(x, y);
    const target = under && root.contains(under) && !under.closest('[data-zoom-root]') ? findDropSlot(gaps, x, y) : null;
    const slot = target?.slot;
    const foldedParent = slot?.folded ? slot.parent : null;
    const fold = foldedParent && current.read(() => source.heads.every(key => {
      const head = $getListItemByKey(key);
      return head && !isContentDescendantOf(foldedParent, head);
    })) ? foldedParent.getKey() : undefined;
    if (waiting !== fold) {
      clearTimeout(timer);
      waiting = fold;
      if (fold) timer = window.setTimeout(reveal, 450, fold);
    }
    if (slot && !valid.has(slot)) {
      valid.set(slot, !slot.folded && current.read(() => {
        const range = $currentRange(source);
        return range !== null && $canDropRange(base, range, slot);
      }));
    }
    landing = slot && valid.get(slot) && getViewRoot(editor) === source.view ? slot : undefined;
    line.hidden = !landing;
    if (target && landing) {
      const right = root.getBoundingClientRect().right;
      line.style.left = `${target.left}px`;
      line.style.top = `${target.top}px`;
      line.style.width = `${Math.max(0, right - target.left)}px`;
    }
    const place = landing;
    const announcement = place ? current.read(() => {
      const parent = place.parent ? $noteLabel(place.parent) : 'Document';
      const position = place.sibling ? `${place.position === 'before' ? 'Before' : 'After'} ${$noteLabel(place.sibling)}` : 'First child';
      return ` → ${position} · ${parent}`;
    }) : fold ? ' · Hold to reveal children' : '';
    if (destination.textContent !== announcement) destination.textContent = announcement;
    ghost.style.left = `${Math.max(0, Math.min(x + 12, window.innerWidth - ghost.offsetWidth))}px`;
    ghost.style.top = `${y + 40 < window.innerHeight ? y + 14 : y - ghost.offsetHeight - 8}px`;
  }
  function scroll() {
    const rect = host === doc.documentElement ? { top: 0, bottom: window.innerHeight } : host.getBoundingClientRect();
    const bounds = root.getBoundingClientRect();
    if (!waiting && !holdScroll && x >= bounds.left && x <= bounds.right) {
      const by = y < rect.top + 28 ? -8 : y > rect.bottom - 28 ? 8 : 0;
      if (by) host.scrollTop += by;
    }
    frame = requestAnimationFrame(scroll);
  }
  function move(event: PointerEvent) {
    if (!own(event)) return;
    // A release can be lost, as to a macOS Ctrl+click context menu, leaving moves without a button.
    if (event.buttons === 0) {
      cancel();
      return;
    }
    if (event.clientX !== x || event.clientY !== y) holdScroll = false;
    x = event.clientX;
    y = event.clientY;
    if (!active) {
      if (nearDown(x, y)) return;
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
    preview();
    event.preventDefault();
  }
  function up(event: PointerEvent) {
    if (!own(event)) return;
    const expected = landing;
    if (active) {
      x = event.clientX;
      y = event.clientY;
      preview();
    }
    const place = landing;
    const tap = !active && nearDown(event.clientX, event.clientY) && row.contains(doc.elementFromPoint(event.clientX, event.clientY));
    cancel();
    if (tap) {
      editor.dispatchCommand(ZOOM_TO_NOTE_COMMAND, { noteId: source.id });
    } else if (place && samePlace(expected, place)) {
      editor.update(() => {
        if (getViewRoot(editor) !== source.view) return;
        const range = $currentRange(source);
        if (range) $dropRange(editor, range, place, source.view, !source.selectedRange && down.pointerType !== 'touch');
      });
    }
  }
  const cancelOwn = (event: PointerEvent) => { if (own(event)) cancel(); };

  doc.addEventListener('pointermove', move, options);
  doc.addEventListener('pointerup', up, options);
  doc.addEventListener('pointercancel', cancelOwn, options);
  root.addEventListener('lostpointercapture', cancelOwn, options);
  doc.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (active) {
      event.preventDefault();
      event.stopPropagation();
    }
    cancel();
  }, options);
  doc.addEventListener('scroll', () => { if (active) preview(); }, options);
  window.addEventListener('blur', cancel, options);
  return cancel;
}
