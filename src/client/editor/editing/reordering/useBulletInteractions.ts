import { useEffect } from 'react';
import type { LexicalEditor } from 'lexical';
import { isBulletHit, isCheckboxHit } from '#client/editor/outline/bullet-hit-test';
import { beginBulletPress } from './bullet-drag';

export function useBulletInteractions(editor: LexicalEditor) {
  useEffect(() => {
    let dispose: (() => void) | undefined;
    const unregister = editor.registerRootListener(root => {
      dispose?.();
      if (!root) return;
      const events = new AbortController();
      const options = { signal: events.signal };
      let cancelPress: (() => void) | null = null;
      let hovered: { row: HTMLElement; mark: 'zoomBulletHover' | 'zoomCheckboxHover' } | null = null;
      const rowAt = (event: Event) => event.target instanceof Element
        ? event.target.closest<HTMLElement>('li.list-item:not(.note-body, .list-nested-item)')
        : null;
      const isBullet = (row: HTMLElement, point: { clientX: number }) => !row.dataset.zoomRoot && isBulletHit(row, point as PointerEvent);

      function clearHover() {
        if (hovered) delete hovered.row.dataset[hovered.mark];
        hovered = null;
      }
      root.addEventListener('pointermove', event => {
        if (cancelPress) return;
        const row = rowAt(event);
        const mark = row && (isBullet(row, event) ? 'zoomBulletHover' : isCheckboxHit(row, event) ? 'zoomCheckboxHover' : null);
        if (hovered?.row === row && hovered.mark === mark) return;
        clearHover();
        if (!row || !mark) return;
        row.dataset[mark] = 'true';
        hovered = { row, mark };
      }, options);
      root.addEventListener('pointerleave', clearHover, options);
      // Safari decides whether a touch may pan before it starts, so the block must already be in place.
      root.addEventListener('touchstart', event => {
        const row = rowAt(event);
        const touch = event.touches[0];
        if (event.touches.length === 1 && touch && row && editor.isEditable() && isBullet(row, touch)) event.preventDefault();
      }, { signal: events.signal, passive: false });
      root.addEventListener('pointerdown', event => {
        const row = rowAt(event);
        if (cancelPress || event.button !== 0 || !event.isPrimary || !row || !isBullet(row, event)) return;
        cancelPress = beginBulletPress(editor, root, row, event, () => { cancelPress = null; clearHover(); });
      }, options);
      dispose = () => { events.abort(); cancelPress?.(); clearHover(); };
    });
    return () => { unregister(); dispose?.(); };
  }, [editor]);
}
