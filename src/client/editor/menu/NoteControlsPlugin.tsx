import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import type { EditorReadMode } from 'lexical';
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { $canOfferFold } from '#client/editor/features/folding/fold-offer';
import { $resolveNoteStateFromDOMNode } from '#client/editor/menu/note-state';
import { OPEN_NOTE_MENU_COMMAND, SET_NOTE_FOLD_COMMAND } from '#client/editor/foundation/commands';
import { $resolveFocusNoteKey } from '#client/editor/outline/note-context';
import { installOutlineSelectionHelpers } from '#client/editor/outline/selection/store';
import { focusEditorRoot } from '#client/editor/runtime/focus';
import { useZoomNoteId } from '#client/editor/view/EditorViewProvider';

interface NoteControlsState {
  target: string | HTMLButtonElement;
  isFolded: boolean;
  canFold: boolean;
  left: number;
  top: number;
  fontSize?: string;
}

interface NoteControlsLayout extends Pick<NoteControlsState, 'left' | 'top' | 'fontSize'> {}

type InteractionSource = 'hover' | 'caret';

const ROW = '.editor-input li.list-item:not(.list-nested-item, .note-body), button[data-collection-toggle]';

const resolveTargetByY = (container: HTMLElement, clientY: number): HTMLElement | null => {
  const items = container.querySelectorAll<HTMLElement>(ROW);
  for (const item of items) {
    const rect = item.getBoundingClientRect();
    if (clientY >= rect.top && clientY <= rect.bottom) {
      return item;
    }
  }
  return null;
};

export function NoteControlsPlugin() {
  const [editor] = useLexicalComposerContext();
  const zoomNoteId = useZoomNoteId();
  const rootRef = useRef(editor.getRootElement());
  const [portalRoot, setPortalRoot] = useState(() => {
    const root = editor.getRootElement();
    return root ? root.closest('.editor-container') : null;
  });
  const [controls, setControls] = useState<NoteControlsState | null>(null);
  const syncActiveControlsRef = useRef<(() => void) | null>(null);
  const hoverElementRef = useRef<HTMLElement | null>(null);
  const interactionSourceRef = useRef<InteractionSource>('hover');

  const resolveLayout = (
    element: HTMLElement,
    root: HTMLElement,
    anchor: HTMLElement
  ): NoteControlsLayout | null => {
    if (!anchor.contains(element)) {
      return null;
    }
    const style = globalThis.getComputedStyle(element);
    const fontSizeValue = style.fontSize.trim();
    const fontSize = fontSizeValue.length > 0 ? fontSizeValue : undefined;
    const rect = element.getBoundingClientRect();
    const anchorRect = anchor.getBoundingClientRect();
    const left = rect.left - anchorRect.left + root.scrollLeft;
    // Centre on the first line, as the bullet is: a row can be taller than its
    // text, such as a zoom root stretched by the desktop toolbar beside it.
    const firstLineCenter = Number.parseFloat(style.paddingTop) + Number.parseFloat(style.lineHeight) / 2;
    const top = rect.top - anchorRect.top + root.scrollTop + firstLineCenter;
    return { left, top, fontSize };
  };

  useEffect(() => {
    installOutlineSelectionHelpers(editor);

    const resolveNoteState = (
      element: HTMLElement,
      readMode: EditorReadMode
    ): Pick<NoteControlsState, 'target' | 'isFolded' | 'canFold'> | null => {
      // A collection supplies its own local toggle outside the editable tree.
      if (element instanceof HTMLButtonElement) {
        return { target: element, isFolded: element.ariaExpanded !== 'true', canFold: true };
      }
      return editor.read(readMode, () => {
        const resolved = $resolveNoteStateFromDOMNode(element);
        if (!resolved) {
          return null;
        }
        return {
          target: resolved.noteKey,
          isFolded: resolved.isFolded,
          canFold: $canOfferFold(editor, resolved.contentItem),
        };
      });
    };

    const resolveSelectionKey = (readMode: EditorReadMode): string | null =>
      editor.read(readMode, () => $resolveFocusNoteKey(editor));

    const resolveSelectionElement = (root: HTMLElement, readMode: EditorReadMode): HTMLElement | null => {
      const key = resolveSelectionKey(readMode);
      if (!key) {
        return null;
      }
      const element = editor.getElementByKey(key);
      if (!(element instanceof HTMLElement)) {
        return null;
      }
      if (!root.contains(element)) {
        return null;
      }
      return element;
    };

    const toggleObserver = new MutationObserver(() => syncActiveControls());
    const resizeObserver = new ResizeObserver(() => syncActiveControls());
    const observedElements = new Set<HTMLElement>();
    const observeLayout = (elements: HTMLElement[]) => {
      const next = new Set(elements);
      for (const element of observedElements) {
        if (!next.has(element)) {
          if (element instanceof HTMLButtonElement) toggleObserver.disconnect();
          resizeObserver.unobserve(element);
          observedElements.delete(element);
        }
      }
      for (const element of next) {
        if (!observedElements.has(element)) {
          if (element instanceof HTMLButtonElement) toggleObserver.observe(element, { attributeFilter: ['aria-expanded'] });
          resizeObserver.observe(element);
          observedElements.add(element);
        }
      }
    };

    const clearControls = () => {
      observeLayout([]);
      setControls(null);
    };

    const syncControlsForElement = (
      element: HTMLElement,
      root: HTMLElement,
      anchor: HTMLElement,
      readMode: EditorReadMode
    ) => {
      const noteState = resolveNoteState(element, readMode);
      if (!noteState) {
        clearControls();
        return;
      }
      const layout = resolveLayout(element, root, anchor);
      if (!layout) {
        clearControls();
        return;
      }
      const zoomRoot = root.querySelector<HTMLElement>('[data-zoom-root]');
      // The root keeps its min-height, so a content height change, such as an
      // animating fold above the row, resizes only its list.
      const content = root.firstElementChild;
      observeLayout([root, element, ...[content, zoomRoot].filter((item) => item instanceof HTMLElement)]);
      setControls({ ...layout, ...noteState });
    };

    function syncActiveControls(readMode: EditorReadMode = 'force-commit') {
      const root = rootRef.current ?? editor.getRootElement();
      const anchor = root ? root.closest<HTMLElement>('.editor-container') : null;
      if (!root || !anchor) {
        clearControls();
        return;
      }

      const grabbed = root.dataset.noteDragSource;
      if (grabbed) {
        hoverElementRef.current = editor.getElementByKey(grabbed);
        interactionSourceRef.current = 'hover';
      }
      const hoverElement = hoverElementRef.current;
      if (hoverElement && !anchor.contains(hoverElement)) {
        hoverElementRef.current = null;
      }

      let selectionElement: HTMLElement | null = null;
      let active: HTMLElement | null = null;
      if (interactionSourceRef.current === 'hover') {
        active = hoverElementRef.current;
        if (!active) {
          selectionElement = resolveSelectionElement(root, readMode);
          active = selectionElement;
        }
      } else {
        selectionElement = resolveSelectionElement(root, readMode);
        active = selectionElement ?? hoverElementRef.current;
      }

      if (!active) {
        clearControls();
        return;
      }
      syncControlsForElement(active, root, anchor, readMode);
    }
    syncActiveControlsRef.current = syncActiveControls;

    const setInteractionSource = (source: InteractionSource): boolean => {
      if (interactionSourceRef.current === source) {
        return false;
      }
      interactionSourceRef.current = source;
      return true;
    };

    const handlePointerMove = (event: PointerEvent | MouseEvent) => {
      const root = rootRef.current ?? editor.getRootElement();
      if (!root) {
        clearControls();
        return;
      }
      const container = root.closest<HTMLElement>('.editor-container');
      if (!container) return;
      const eventTarget = event.target;
      const eventTargetElement = eventTarget instanceof Element ? eventTarget : null;
      const grabbed = root.dataset.noteDragSource;
      if (grabbed) {
        if (hoverElementRef.current !== editor.getElementByKey(grabbed)) syncActiveControls();
        return;
      }
      if (container.querySelector('[data-note-menu]')) {
        return;
      }
      if (eventTargetElement && !container.contains(eventTargetElement)) {
        return;
      }
      const layer = container.querySelector<HTMLElement>('.note-controls-layer');
      const trackingRect = (layer ?? container).getBoundingClientRect();
      if (
        event.clientX < trackingRect.left ||
        event.clientX > trackingRect.right ||
        event.clientY < trackingRect.top ||
        event.clientY > trackingRect.bottom
      ) {
        return;
      }

      if (hoverElementRef.current) {
        const rect = hoverElementRef.current.getBoundingClientRect();
        if (event.clientY >= rect.top && event.clientY <= rect.bottom) {
          const sourceChanged = setInteractionSource('hover');
          if (sourceChanged) {
            syncActiveControls();
          }
          return;
        }
      }

      const candidate = eventTargetElement?.closest<HTMLElement>(ROW);
      const nextHover = candidate ?? resolveTargetByY(container, event.clientY);

      if (!nextHover) {
        return;
      }

      const sourceChanged = setInteractionSource('hover');
      if (nextHover === hoverElementRef.current) {
        if (sourceChanged) {
          syncActiveControls();
        }
        return;
      }

      hoverElementRef.current = nextHover;
      syncActiveControls();
    };

    const handleFocus = (event: FocusEvent) => {
      const row = event.target;
      if (!(row instanceof HTMLButtonElement) || !row.matches(ROW)) return;
      if (!rootRef.current?.closest('.editor-container')?.contains(row)) return;
      hoverElementRef.current = row;
      setInteractionSource('hover');
      syncActiveControls();
    };

    const handleScroll = () => {
      syncActiveControls();
    };

    const handleResize = () => {
      syncActiveControls();
    };

    const handleKeyDown = () => {
      const sourceChanged = setInteractionSource('caret');
      if (sourceChanged) {
        syncActiveControls();
      }
    };

    let currentRoot = rootRef.current ?? editor.getRootElement();
    if (currentRoot) {
      rootRef.current = currentRoot;
      currentRoot.addEventListener('scroll', handleScroll);
      currentRoot.addEventListener('keydown', handleKeyDown);
    }

    document.addEventListener('pointermove', handlePointerMove);
    document.addEventListener('focusin', handleFocus);

    const unregisterRootListener = editor.registerRootListener((nextRoot, previousRoot) => {
      if (previousRoot) {
        previousRoot.removeEventListener('scroll', handleScroll);
        previousRoot.removeEventListener('keydown', handleKeyDown);
      }
      currentRoot = nextRoot;
      rootRef.current = nextRoot;
      setPortalRoot(nextRoot ? nextRoot.closest<HTMLElement>('.editor-container') : null);
      if (currentRoot) {
        currentRoot.addEventListener('scroll', handleScroll);
        currentRoot.addEventListener('keydown', handleKeyDown);
      }
      syncActiveControls();
    });

    // A listener's read must not flush an update another listener started; see EditorReadMode.
    const unregisterUpdate = editor.registerUpdateListener(() => {
      syncActiveControls('latest');
    });
    const unregisterEditable = editor.registerEditableListener(() => {
      syncActiveControls('latest');
    });

    globalThis.addEventListener('resize', handleResize);

    return () => {
      syncActiveControlsRef.current = null;
      unregisterRootListener();
      unregisterUpdate();
      unregisterEditable();
      resizeObserver.disconnect();
      globalThis.removeEventListener('resize', handleResize);
      document.removeEventListener('pointermove', handlePointerMove);
      document.removeEventListener('focusin', handleFocus);
      if (currentRoot) {
        currentRoot.removeEventListener('scroll', handleScroll);
        currentRoot.removeEventListener('keydown', handleKeyDown);
      }
      clearControls();
    };
  }, [editor]);

  useEffect(() => {
    // ZoomPlugin publishes the view root in a later sibling effect.
    queueMicrotask(() => {
      syncActiveControlsRef.current?.();
    });
  }, [zoomNoteId]);

  if (!portalRoot || !controls) {
    return null;
  }
  const style: CSSProperties = {
    left: controls.left,
    top: controls.top,
  };
  if (controls.fontSize) {
    style.fontSize = controls.fontSize;
  }

  const { target } = controls;
  const onMenuPointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (typeof target !== 'string') return;
    event.preventDefault();
    event.stopPropagation();
    // No focusEditorRoot here: NoteMenuPlugin closes the menu when a selection change lands while
    // the editor root holds focus, so focusing before the dispatch would immediately dismiss the
    // menu this click is opening. The menu takes focus itself and restores it on close.
    editor.dispatchCommand(OPEN_NOTE_MENU_COMMAND, { noteItemKey: target, anchor: 'controls' });
  };

  const onFoldPointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    focusEditorRoot(editor);
    if (typeof target === 'string') {
      editor.dispatchCommand(SET_NOTE_FOLD_COMMAND, { state: 'toggle', noteItemKey: target });
    } else {
      target.click();
    }
  };

  return createPortal(
    <div className="note-controls-layer" contentEditable={false} aria-hidden="true">
      <div
        className="note-controls"
        style={style}
      >
        {typeof target === 'string' && (
          <button
            type="button"
            className="note-controls__button note-controls__button--menu"
            onPointerDown={onMenuPointerDown}
            aria-label="Open note menu"
            tabIndex={-1}
          />
        )}
        {controls.canFold ? (
          <button
            type="button"
            className={
              controls.isFolded
                ? 'note-controls__button note-controls__button--folded'
                : 'note-controls__button note-controls__button--expanded'
            }
            onPointerDown={onFoldPointerDown}
            aria-label={controls.isFolded ? 'Expand note' : 'Collapse note'}
            tabIndex={-1}
          />
        ) : null}
      </div>
    </div>,
    portalRoot
  );
}
