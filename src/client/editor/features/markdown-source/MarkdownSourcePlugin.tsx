import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { SKIP_DOM_SELECTION_TAG } from 'lexical';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { $applyTree } from '../../../../headless/outline-tree/apply';
import { $readTree } from '../../../../headless/outline-tree/read';
import type { Reading } from './carry-identity';
import type { SourceHandle } from './source-editor';
import { carryIdentity, droppedIds } from './carry-identity';
import { readText, writeTree } from './text-format-api';
import './markdown-source.css';

/** Marks the editor updates this pane makes, so it doesn't write them back into itself. */
const MARKDOWN_SOURCE_TAG = 'markdown-source';
const OUTLINE_PAUSE_MS = 250;
const SOURCE_PAUSE_MS = 350;

const describe = (error: unknown) => (error instanceof Error ? error.message : String(error));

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
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [loaded, setLoaded] = useState<'loading' | 'ready' | 'failed'>('loading');
  const sourceRef = useRef<SourceHandle | null>(null);
  // The text both sides last agreed on, with the editor's tree, cache IDs included.
  const baseRef = useRef<Reading | null>(null);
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

  const fromOutline = useEffectEvent(async (source: string) => {
    const ticket = ++sequenceRef.current;
    const tree = editor.getEditorState().read($readTree);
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
    baseRef.current = { text: written.text, tree, lines: written.lines };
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
    let reading: Reading;
    try {
      reading = await readText(text);
    } catch (error) {
      // The text stays unapplied and unreplaced; the next pause in typing retries.
      if (ticket === sequenceRef.current) setStatus(`Not applied: ${describe(error)}`);
      return;
    }
    if (ticket !== sequenceRef.current || (closing === undefined && sourceRef.current?.text() !== text)) return;
    const live = editor.getEditorState().read($readTree);
    const deletedInOutline = new Set(droppedIds(agreed.tree, live));
    const dropped = droppedIds(agreed.tree, reading.tree).filter((id) => !deletedInOutline.has(id));
    if (dropped.length > 0) {
      setWarning(`Not applied: this removes id:: ${dropped.join(', ')}, which links may point to. Restore it or delete the note in the outline.`);
      return;
    }
    setWarning(null);
    const merged = carryIdentity(agreed, reading, live);
    // The caret stays in the source while the outline changes under it. A closing pane's apply
    // is left untagged, so a pane reopened meanwhile follows it.
    const tag = closing === undefined ? [MARKDOWN_SOURCE_TAG, SKIP_DOM_SELECTION_TAG] : [SKIP_DOM_SELECTION_TAG];
    editor.update(() => $applyTree(merged), { tag, discrete: true });
    baseRef.current = { text, tree: editor.getEditorState().read($readTree), lines: reading.lines };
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
