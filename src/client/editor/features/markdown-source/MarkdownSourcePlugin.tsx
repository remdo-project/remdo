import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { SKIP_DOM_SELECTION_TAG } from 'lexical';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { applyUpdate, Doc, encodeStateAsUpdate, encodeStateVector } from 'yjs';
import { useCollaborationStatus } from '#client/editor/runtime/collaboration';
import { $applyTree } from '../../../../headless/outline-tree/apply';
import { $readTree } from '../../../../headless/outline-tree/read';
import { trackCacheIds } from '../../../../headless/outline-tree/track';
import type { Document } from '../../../../headless/outline-tree/tree';
import { applyTree, readTree } from '../../../../headless/outline-tree/yjs';
import type { SourceHandle } from './source-editor';
import { droppedIds } from './dropped-ids';
import { readText, writeTree } from './text-format-api';
import './markdown-source.css';

/** Marks the editor updates this pane makes, so it doesn't write them back into itself. */
const MARKDOWN_SOURCE_TAG = 'markdown-source';
const OUTLINE_PAUSE_MS = 250;
const SOURCE_PAUSE_MS = 350;

const describe = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The text both sides last agreed on, the tree it was written from, and that tree's Yjs state. */
interface Agreed {
  text: string;
  tree: Document;
  state: Uint8Array | null;
}

function fork(state: Uint8Array, clientID: number): Doc {
  const doc = new Doc();
  doc.clientID = clientID;
  applyUpdate(doc, state);
  return doc;
}

export interface MarkdownSourcePane {
  /** The saved text of the document the editor holds. */
  loadSource: (signal: AbortSignal) => Promise<string>;
  portalRoot: HTMLElement | null;
}

/**
 * The open document's Markdown, kept in step with the outline both ways: outline changes are
 * written through the text format's writer, and source edits are read by its reader and applied
 * to the editor, whose room saves them to the file.
 */
export function MarkdownSourcePlugin({ loadSource, portalRoot }: MarkdownSourcePane) {
  const [editor] = useLexicalComposerContext();
  const { session } = useCollaborationStatus();
  // One Yjs client for all of this pane's applies: each fork starts from a state holding its earlier ones.
  const [clientID] = useState(() => new Doc().clientID);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [loaded, setLoaded] = useState<'loading' | 'ready' | 'failed'>('loading');
  const sourceRef = useRef<SourceHandle | null>(null);
  const baseRef = useRef<Agreed | null>(null);
  // The saved text, whose spelling the pane keeps until both sides first agree.
  const savedRef = useRef<string | null>(null);
  const [following, setFollowing] = useState(false);
  // Source typed since the last apply, which outline changes mustn't overwrite.
  const typingRef = useRef(false);
  // An outline change the pane hasn't shown yet, which it follows after the next apply.
  const missedRef = useRef(false);
  const sourceTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  // Only the latest request's reply is used.
  const sequenceRef = useRef(0);
  // The latest source request's ticket.
  const sourceTicketRef = useRef(0);
  // Source edits apply only while the outline reads back the same from its Markdown.
  const [faithful, setFaithful] = useState(true);
  const faithfulRef = useRef(true);
  const [status, setStatus] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);

  // The tree is read from the very state it's paired with, so an apply forked from it can't undo
  // a change the tree hadn't shown.
  const agreeable = (): Omit<Agreed, 'text'> => {
    const doc = session.getDoc();
    if (!doc) return { tree: editor.getEditorState().read($readTree), state: null };
    const state = encodeStateAsUpdate(doc);
    return { tree: readTree(fork(state, clientID)), state };
  };

  const fromOutline = useEffectEvent(async (source: string) => {
    const ticket = ++sequenceRef.current;
    const { tree, state } = agreeable();
    let written: Awaited<ReturnType<typeof writeTree>>;
    try {
      written = await writeTree(tree, source);
    } catch (error) {
      if (ticket === sequenceRef.current) {
        missedRef.current = true;
        setStatus(`Not following the outline: ${describe(error)}`);
      } else if (sourceTicketRef.current > ticket) {
        missedRef.current = true;
      }
      return;
    }
    if (ticket !== sequenceRef.current || typingRef.current) {
      if (typingRef.current || sourceTicketRef.current > ticket) missedRef.current = true;
      return;
    }
    missedRef.current = false;
    baseRef.current = { text: written.text, tree, state };
    faithfulRef.current = written.faithful;
    setFaithful(written.faithful);
    sourceRef.current?.setEditable(written.faithful);
    sourceRef.current?.replace(written.text);
    setFollowing(true);
    setStatus(null);
  });

  // `closing` is the text of a pane closing with source typed since the last apply.
  const fromSource = useEffectEvent(async (closing?: string) => {
    const text = closing ?? sourceRef.current?.text();
    const agreed = baseRef.current;
    if (text === undefined || !agreed || !faithfulRef.current) return;
    const ticket = ++sequenceRef.current;
    sourceTicketRef.current = ticket;
    let next: Document;
    try {
      next = await readText(text);
    } catch (error) {
      // The text stays unapplied and unreplaced; the next pause in typing retries.
      if (ticket === sequenceRef.current) setStatus(`Not applied: ${describe(error)}`);
      return;
    }
    if (ticket !== sequenceRef.current || (closing === undefined && sourceRef.current?.text() !== text)) return;
    const live = editor.getEditorState().read($readTree);
    const deletedInOutline = new Set(droppedIds(agreed.tree, live));
    const dropped = droppedIds(agreed.tree, next).filter((id) => !deletedInOutline.has(id));
    if (dropped.length > 0) {
      setWarning(`Not applied: this removes id:: ${dropped.join(', ')}, which links may point to. Restore it or delete the note in the outline.`);
      return;
    }
    setWarning(null);
    const tracked = trackCacheIds(agreed.tree, next);
    const doc = session.getDoc();
    if (doc && agreed.state) {
      // Applied to the state the source was written from and merged in, so Yjs keeps what others
      // changed since, as between two editors.
      const shadow = fork(agreed.state, clientID);
      const before = encodeStateVector(shadow);
      applyTree(shadow, tracked);
      applyUpdate(doc, encodeStateAsUpdate(shadow, before), MARKDOWN_SOURCE_TAG);
      baseRef.current = { text, tree: readTree(shadow), state: encodeStateAsUpdate(shadow) };
    } else {
      // The caret stays in the source while the outline changes under it. A closing pane's apply
      // is left untagged, so a pane reopened meanwhile follows it.
      const tag = closing === undefined ? [MARKDOWN_SOURCE_TAG, SKIP_DOM_SELECTION_TAG] : [SKIP_DOM_SELECTION_TAG];
      editor.update(() => $applyTree(tracked), { tag, discrete: true });
      baseRef.current = { text, tree: editor.getEditorState().read($readTree), state: null };
    }
    typingRef.current = false;
    setStatus(null);
    if (missedRef.current) void fromOutline(text);
  });

  const load = useEffectEvent(loadSource);

  const edited = useEffectEvent(() => {
    typingRef.current = true;
    clearTimeout(sourceTimerRef.current);
    sourceTimerRef.current = setTimeout(() => { void fromSource(); }, SOURCE_PAUSE_MS);
  });

  const outlineChanged = useEffectEvent(() => {
    const source = baseRef.current?.text ?? savedRef.current;
    if (source === null) return;
    if (!typingRef.current) {
      void fromOutline(source);
      return;
    }
    missedRef.current = true;
    // Deleting the note in the outline may resolve the warning.
    if (warning) edited();
  });

  // CodeMirror loads with the pane, outside the editor's own bundle.
  useEffect(() => {
    let current = true;
    let handle: SourceHandle | null = null;
    import('./source-editor').then(({ createSourceEditor }) => {
      if (!current || !hostRef.current) return;
      handle = createSourceEditor(hostRef.current, edited);
      handle.replace(baseRef.current?.text ?? '');
      handle.setEditable(faithfulRef.current);
      sourceRef.current = handle;
      setLoaded('ready');
    }, () => {
      if (current) setLoaded('failed');
    });
    return () => {
      current = false;
      if (handle && typingRef.current) void fromSource(handle.text());
      handle?.destroy();
      sourceRef.current = null;
    };
  }, [portalRoot]);

  useEffect(() => {
    const controller = new AbortController();
    let outlineTimer: ReturnType<typeof setTimeout> | undefined;
    load(controller.signal).then((saved) => {
      savedRef.current = saved;
      return fromOutline(saved);
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setStatus(`Could not load: ${describe(error)}`);
    });
    const unregister = editor.registerUpdateListener(({ tags, dirtyElements, dirtyLeaves }) => {
      if (tags.has(MARKDOWN_SOURCE_TAG) || (dirtyElements.size === 0 && dirtyLeaves.size === 0)) return;
      clearTimeout(outlineTimer);
      outlineTimer = setTimeout(outlineChanged, OUTLINE_PAUSE_MS);
    });
    return () => {
      controller.abort();
      unregister();
      clearTimeout(outlineTimer);
      clearTimeout(sourceTimerRef.current);
    };
  }, [editor]);

  if (!portalRoot) return null;
  return createPortal(
    <section aria-label="Markdown source" className="markdown-source">
      <header className="markdown-source-header">
        <span>Markdown</span>
        <span className="markdown-source-status" role="status">{status}</span>
      </header>
      {warning && <p className="markdown-source-warning" role="alert">{warning}</p>}
      {!faithful && <p className="markdown-source-warning" role="alert">Read only: the outline doesn&apos;t read back the same from Markdown, as a note nested past the format&apos;s depth doesn&apos;t.</p>}
      {(loaded === 'loading' || (loaded === 'ready' && !following && status === null)) && <p className="markdown-source-loading">Loading editor…</p>}
      {loaded === 'failed' && <p className="markdown-source-loading" role="alert">The Markdown editor didn&apos;t load. Reload the page to retry.</p>}
      <div className="markdown-source-editor" hidden={loaded !== 'ready' || !following} ref={hostRef} />
    </section>,
    portalRoot,
  );
}
