import { $isLinkNode } from '@lexical/link';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { useLexicalSubscription } from '@lexical/react/useLexicalSubscription';
import type { LexicalSubscription } from '@lexical/react/useLexicalSubscription';
import { $getNodeByKey } from 'lexical';
import type { EditorState, LexicalEditor, NodeKey } from 'lexical';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { canAnimateFold, FOLD_ANIMATION } from '#client/editor/outline/fold-animation';
import { $getListItemByKey } from '#client/editor/outline/list-structure';
import { $getNoteAncestorPath } from '#client/editor/outline/note-traversal';
import type { NotePathItem } from '#client/editor/outline/note-traversal';
import { $resolveNoteForSelectionPoint } from '#client/editor/outline/selection/body-region';
import { getParentContentItem } from '#client/editor/outline/selection/tree';
import { $getNoteId } from '#client/editor/runtime/note-ids/note-id-state';
import { focusEditorRoot } from '#client/editor/runtime/focus';
import { useEditorViewActions, useZoomNoteId } from '#client/editor/view/EditorViewProvider';
import { formatNavigationLabel } from '#client/ui/navigation-label';
import { $backlinkIndex, $backlinkPassages, $backlinkTarget, $visibleBacklinks } from './backlinks';
import type { BacklinkCollection, BacklinkPassage } from './backlinks';
import './backlinks.css';

function backlinkSubscription(editor: LexicalEditor, docId: string): LexicalSubscription<{
  state: EditorState;
  index: ReturnType<typeof $backlinkIndex>;
}> {
  const read = (state: EditorState) => ({ state, index: state.read(() => $backlinkIndex(docId)) });
  let snapshot = read(editor.getEditorState());
  return {
    initialValueFn: () => {
      if (snapshot.state !== editor.getEditorState()) snapshot = read(editor.getEditorState());
      return snapshot;
    },
    subscribe: notify => editor.registerUpdateListener(({ editorState, dirtyElements, dirtyLeaves }) => {
      if (!dirtyElements.size && !dirtyLeaves.size) return;
      // Text edits also dirty the root's text cache. Only changes to the
      // elements below it (or a full state replacement) can change membership.
      if (dirtyLeaves.size && !Array.from(dirtyElements).some(([key, changed]) => changed && key !== 'root')) {
        const displayed = editorState.read(() => Array.from(dirtyLeaves).some(key => {
          const note = $resolveNoteForSelectionPoint($getNodeByKey(key));
          return note && snapshot.index.displayKeys.has(note.getKey());
        }));
        if (!displayed) return;
        snapshot = { state: editorState, index: snapshot.index };
      } else {
        snapshot = read(editorState);
      }
      notify(snapshot);
    }),
  };
}

interface Visit {
  ownerId: string;
  sourceId: string;
  zoomNoteId: string;
  linkKey: NodeKey;
  from: string | undefined;
}

function $resolvePassage(visit: Visit, docId: string) {
  const link = $getNodeByKey(visit.linkKey);
  if (!$isLinkNode(link) || $backlinkTarget(link, docId) !== visit.ownerId) return null;
  const source = $resolveNoteForSelectionPoint(link);
  if (!source || $getNoteId(source) !== visit.sourceId) return null;
  if (visit.zoomNoteId === visit.sourceId) return link;
  const parent = getParentContentItem(source);
  return parent && $getNoteId(parent) === visit.zoomNoteId ? link : null;
}

function compactBacklinkTarget(passages: BacklinkPassage[], target: NotePathItem | undefined, owner: string) {
  const [passage] = passages;
  if (!passage || passages.length !== 1 || !target?.label.trim()) return null;
  if (!passage.inTitle && target.label.trim() === owner) return null;
  // The link picker leaves a space after the link.
  const [link, extra] = passage.parts.filter(part => part.text.trim());
  return link?.match && !extra && link.text.trim() === owner ? target : null;
}

function $entries(collection: BacklinkCollection, docId: string) {
  return collection.sources.map((key) => {
    const source = $getListItemByKey(key)!;
    const path = $getNoteAncestorPath(source);
    const sourceId = path.at(-1)!.noteId;
    const passages = $backlinkPassages(source, collection.ownerId, docId);
    // A compact path names the zoom root. The original link still owns focus.
    const context = passages[0]?.inTitle ? path.slice(0, -1) : path;
    const compact = compactBacklinkTarget(passages, context.at(-1), collection.label.trim());
    const ancestors = compact ? context.slice(0, -1) : context;
    return {
      sourceId,
      zoomNoteId: compact?.noteId ?? sourceId,
      compactTitle: compact?.label.trim(),
      path: ancestors.map(item => formatNavigationLabel(item.label)).join(' › '),
      passages,
    };
  });
}

// Keep the buttons outside contenteditable. The leading body (or title)
// reserves space for the collection, including wrapped passages on resize.
function Backlinks({ editor, collection, zoomed, expanded, toggle, onClosed, children }: {
  editor: LexicalEditor;
  collection: BacklinkCollection;
  zoomed: boolean;
  expanded: boolean;
  toggle: () => void;
  onClosed: (id: string) => void;
  children: React.ReactNode;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const wasExpandedRef = useRef(expanded);
  const anchor = editor.getElementByKey(collection.anchorKey);
  const name = `--backlinks-${editor.getKey()}-${collection.anchorKey}`;
  useLayoutEffect(() => {
    if (!anchor) return;
    anchor.style.setProperty('anchor-name', name);
    anchor.dataset.backlinks = 'true';
    return () => {
      anchor.style.removeProperty('anchor-name');
      anchor.style.removeProperty('--backlinks-height');
      delete anchor.dataset.backlinks;
    };
  }, [anchor, name]);

  useLayoutEffect(() => {
    if (!anchor) return;
    const container = containerRef.current!;
    const animate = wasExpandedRef.current !== expanded && canAnimateFold();
    wasExpandedRef.current = expanded;
    const margin = () => Number.parseFloat(getComputedStyle(anchor).marginBlockEnd);
    const from = animate ? margin() : 0;
    if (animate) {
      for (const animation of [...anchor.getAnimations(), ...container.getAnimations()]) {
        if (animation.id === FOLD_ANIMATION.id) animation.cancel();
      }
    }
    // On reversal, the in-flight gap is smaller than the rendered passages.
    const expandedMargin = animate && !expanded ? margin() : 0;
    const reserveSpace = () => {
      anchor.style.setProperty('--backlinks-height', `${container.getBoundingClientRect().height}px`);
    };
    if (expanded) reserveSpace();
    else anchor.style.removeProperty('--backlinks-height');

    // The passages and the gap in the editable outline must move together.
    if (animate) {
      const to = margin();
      const gap = anchor.animate({ marginBlockEnd: [`${from}px`, `${to}px`] }, FOLD_ANIMATION);
      const full = expanded ? to : expandedMargin;
      const clipPath = [from, to].map(height => `inset(0 0 ${full - height}px)`);
      container.animate({ clipPath }, FOLD_ANIMATION);
      if (!expanded) gap.onfinish = () => onClosed(collection.ownerId);
    }
    if (!expanded) return;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(reserveSpace);
    });
    observer.observe(container);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [anchor, expanded, collection.ownerId, onClosed]);

  return (
    <div
      className="backlinks remdo-outline"
      data-at-root={zoomed || undefined}
      ref={containerRef}
      style={{ positionAnchor: name }}
    >
      <button
        aria-expanded={expanded}
        aria-label={`Backlinks for ${formatNavigationLabel(collection.label)} (${collection.sources.length})`}
        className="backlinks-toggle"
        data-collection-toggle=""
        onMouseDown={event => event.preventDefault()}
        onClick={toggle}
        type="button"
      >
        Backlinks <span>{collection.sources.length}</span>
      </button>
      {children && <div inert={!expanded}>{children}</div>}
    </div>
  );
}

export function BacklinksPlugin({ docId }: { docId: string }) {
  const [editor] = useLexicalComposerContext();
  const zoomId = useZoomNoteId();
  const { requestZoomNoteId, zoomRouteKey } = useEditorViewActions();
  const [expanded, setExpanded] = useState<string | null>(null);
  const [closing, setClosing] = useState<string | null>(null);
  const onClosed = useCallback((id: string) => setClosing(current => current === id ? null : current), []);
  const pendingRef = useRef<Visit | null>(null);
  const returnsRef = useRef(new Map<string, Visit>());
  const subscription = useCallback((editor: LexicalEditor) => backlinkSubscription(editor, docId), [docId]);
  const { state, index } = useLexicalSubscription(subscription);
  const collections = useMemo(() => state.read(() => $visibleBacklinks(index, zoomId)), [state, index, zoomId]);

  function openPassage(next: Visit) {
    if (!editor.getEditorState().read(() => $resolvePassage(next, docId))) return;
    pendingRef.current = next;
    if (zoomRouteKey) returnsRef.current.set(zoomRouteKey, next);
    requestZoomNoteId(next.zoomNoteId, 'push');
  }

  useEffect(() => {
    const visit = pendingRef.current;
    if (visit && visit.zoomNoteId === zoomId && (!zoomRouteKey || visit.from !== zoomRouteKey)) {
      // Run after ordinary zoom entry, which can place the caret on a child.
      const frame = requestAnimationFrame(() => {
        pendingRef.current = null;
        const element = editor.getElementByKey(visit.linkKey);
        if (editor.isEditable()) {
          focusEditorRoot(editor);
          editor.update(() => {
            $resolvePassage(visit, docId)?.selectStart();
          });
        } else {
          element?.focus({ preventScroll: true });
        }
        element?.scrollIntoView({ block: 'nearest' });
      });
      return () => cancelAnimationFrame(frame);
    }
    const previous = zoomRouteKey && returnsRef.current.get(zoomRouteKey);
    if (!previous) return;
    let frame = requestAnimationFrame(() => {
      returnsRef.current.delete(zoomRouteKey);
      setExpanded(previous.ownerId);
      frame = requestAnimationFrame(() => {
        const root = editor.getRootElement()?.parentElement;
        const entry = root?.querySelector(`[data-backlink-source="${previous.sourceId}"]`);
        const passage = entry?.querySelector<HTMLButtonElement>(`[data-backlink-key="${previous.linkKey}"]`)
          ?? entry?.querySelector('button');
        passage?.focus();
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [docId, editor, zoomId, zoomRouteKey]);

  return collections.map((collection) => {
    const { ownerId } = collection;
    const open = expanded === ownerId;
    const entries = open || closing === ownerId ? state.read(() => $entries(collection, docId)) : null;
    return (
      <Backlinks
        collection={collection}
        editor={editor}
        expanded={open}
        key={ownerId}
        onClosed={onClosed}
        toggle={() => {
          setClosing(expanded && collections.some(item => item.ownerId === expanded) && canAnimateFold() ? expanded : null);
          setExpanded(open ? null : ownerId);
        }}
        zoomed={ownerId === zoomId}
      >
        {entries?.map(({ sourceId, zoomNoteId, path, compactTitle, passages }) => (
          <div className="backlink-entry" data-backlink-source={sourceId} key={sourceId}>
            {path && !compactTitle && <div className="backlink-path">{path}</div>}
            {passages.map(({ linkKey, parts }) => (
              <button
                className="backlink-passage"
                data-backlink-key={linkKey}
                key={linkKey}
                onClick={() => openPassage({ ownerId, sourceId, zoomNoteId, linkKey, from: zoomRouteKey })}
                type="button"
              >
                {compactTitle && path && <><span className="backlink-path">{path} ›</span>{' '}</>}
                {compactTitle ?? parts.map(({ key, text, match }) => match ? <strong key={key}>{text}</strong> : text)}
              </button>
            ))}
          </div>
        ))}
      </Backlinks>
    );
  });
}
