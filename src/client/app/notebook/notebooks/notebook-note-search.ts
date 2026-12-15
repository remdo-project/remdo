import { useEffect, useState } from 'react';
import type { EditorNoteSnapshot, NoteRead, OutlineNoteRead, SearchResult } from '#note-sdk';
import { isLikelyFetchUnavailableError } from '#client/browser/fetch-unavailable';
import { useOnline } from '#client/browser/useOnline';
import { outlineBodyText, outlineNoteText } from '#client/editor/shell/outline-text';
import type { Run } from '#client/editor/shell/outline-text';
import { CHILD_PREVIEW_LIMIT, SEARCH_RESULT_LIMIT } from '#client/search/limits';
import { tokenizeQuery } from '#client/search/query-match';
import { accountNotes } from './notes-api';

/** A note another notebook holds, as a result row shows it: its path starts at its notebook. */
export interface NotebookNoteMatch {
  ref: string;
  result: SearchResult;
}

export interface NotebookNoteSearch {
  status: 'idle' | 'pending' | 'offline' | 'failed' | 'ready';
  /** Empty until ready. */
  matches: NotebookNoteMatch[];
  hasMore: boolean;
}

type Unanswered = Exclude<NotebookNoteSearch['status'], 'ready'>;
// Shared, so a render that changes nothing hands consumers the same object.
const unanswered = (status: Unanswered): NotebookNoteSearch => ({ status, matches: [], hasMore: false });
const UNANSWERED: Record<Unanswered, NotebookNoteSearch> = {
  idle: unanswered('idle'),
  pending: unanswered('pending'),
  offline: unanswered('offline'),
  failed: unanswered('failed'),
};

const snapshot = (ref: string, text: string, fields: Partial<EditorNoteSnapshot> = {}): EditorNoteSnapshot => (
  { id: ref, text, body: null, checked: false, folded: false, children: null, ...fields }
);

const outlineText = (note: OutlineNoteRead) => outlineNoteText(note.name ?? null, (note.runs ?? []) as Run[]);

function outlineSnapshot(note: OutlineNoteRead): EditorNoteSnapshot {
  const bodies = (note.children ?? []).flatMap((child) => (
    child.kind === 'body' ? [outlineBodyText((child.blocks ?? []) as Run[][])] : []
  ));
  return snapshot(note.ref, outlineText(note), {
    body: bodies.length > 0 ? bodies.join('\n') : null,
    checked: note.checked,
  });
}

function matchOf(note: OutlineNoteRead, path: readonly EditorNoteSnapshot[]): NotebookNoteMatch {
  const outline = (note.children ?? []).filter((child): child is OutlineNoteRead => child.kind === 'outlineNote');
  const preview = outline.slice(0, CHILD_PREVIEW_LIMIT);
  return {
    ref: note.ref,
    result: {
      note: path.at(-1)!,
      path,
      childPreview: {
        notes: preview.map(outlineSnapshot),
        markers: preview.map((child) => child.marker),
        totalCount: note.outlineChildCount ?? outline.length,
      },
    },
  };
}

/**
 * The outline notes' matches a Read with a query returns, in its order; notebooks matching by
 * name are left to the notebook list, which matches names itself. A match's path names its
 * notebook and the outline notes above it; documents and folders are left out, since only a
 * notebook's README opens in the app.
 */
export function notebookNoteMatches(root: NoteRead): NotebookNoteMatch[] {
  const matches: NotebookNoteMatch[] = [];
  const visit = (note: NoteRead, path: readonly EditorNoteSnapshot[]) => {
    let below = path;
    if (note.kind === 'notebook') below = [snapshot(note.ref, note.text)];
    else if (note.kind === 'outlineNote') {
      below = [...path, outlineSnapshot(note)];
      if (note.matched) matches.push(matchOf(note, below));
    }
    for (const child of note.children ?? []) visit(child, below);
  };
  visit(root, []);
  return matches;
}

/**
 * The notes of the account's notebooks, other than `exclude`, that match `query`. A query
 * without tokens matches nothing, so it isn't sent, and queries with the same tokens share a read.
 */
export function useNotebookNoteSearch(query: string, exclude: string | null, enabled: boolean): NotebookNoteSearch {
  const online = useOnline();
  const tokens = tokenizeQuery(query).join(' ');
  const asked = enabled && tokens.length > 0 ? `${exclude ?? ''}\n${tokens}` : null;
  const [answer, setAnswer] = useState<{ asked: string; search: NotebookNoteSearch } | null>(null);

  useEffect(() => {
    if (asked === null || !online) return;
    const controller = new AbortController();
    const settle = (search: NotebookNoteSearch) => {
      if (!controller.signal.aborted) setAnswer({ asked, search });
    };
    const request = { query: tokens, limit: SEARCH_RESULT_LIMIT, childLimit: CHILD_PREVIEW_LIMIT, ...(exclude ? { exclude } : {}) };
    accountNotes.read('me', { ...request, signal: controller.signal }).then(
      (root) => settle({
        status: 'ready',
        matches: notebookNoteMatches(root),
        hasMore: 'moreMatches' in root && root.moreMatches === true,
      }),
      (error: unknown) => settle(UNANSWERED[!navigator.onLine || isLikelyFetchUnavailableError(error) ? 'offline' : 'failed']),
    );
    return () => {
      controller.abort();
      // The next run asks again, so a failure must not stand in for that answer while it's pending.
      setAnswer((current) => (current?.search.status === 'ready' ? current : null));
    };
  }, [asked, exclude, online, tokens]);

  if (asked === null) return UNANSWERED.idle;
  if (answer?.asked === asked) return answer.search;
  return UNANSWERED[online ? 'pending' : 'offline'];
}
