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
      let hovered: HTMLElement | null = null;
      const rowAt = (event: PointerEvent) => event.target instanceof Element
        ? event.target.closest<HTMLElement>('li.list-item:not(.note-body, .list-nested-item, [data-zoom-root])')
        : null;

      function clearHover() {
        if (hovered) {
          delete hovered.dataset.zoomBulletHover;
          delete hovered.dataset.zoomCheckboxHover;
          hovered = null;
        }
      }
      root.addEventListener('pointermove', event => {
        if (cancelPress) return;
        const row = rowAt(event);
        clearHover();
        if (!row) return;
        if (isBulletHit(row, event)) row.dataset.zoomBulletHover = 'true';
        else if (isCheckboxHit(row, event)) row.dataset.zoomCheckboxHover = 'true';
        else return;
        hovered = row;
      }, options);
      root.addEventListener('pointerleave', clearHover, options);
      root.addEventListener('pointerdown', event => {
        const row = rowAt(event);
        if (cancelPress || event.button !== 0 || !event.isPrimary || !row || !isBulletHit(row, event)) return;
        cancelPress = beginBulletPress(editor, root, row, event, () => { cancelPress = null; });
      }, options);
      dispose = () => { events.abort(); cancelPress?.(); clearHover(); };
    });
    return () => { unregister(); dispose?.(); };
  }, [editor]);
}
