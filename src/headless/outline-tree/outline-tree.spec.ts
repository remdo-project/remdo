import { readFileSync } from 'node:fs';
import { $createLinkNode } from '@lexical/link';
import { $isListItemNode } from '@lexical/list';
import type { ListItemNode } from '@lexical/list';
import { $createLineBreakNode, $createTextNode, $getRoot, $isElementNode, $isTextNode, $setState, createEditor } from 'lexical';
import type { LexicalNode } from 'lexical';
import { describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import { readTestDocument } from '#tests-common/test-document';
import { $isNoteFolded, $setNoteFolded } from '#client/editor/outline/fold-state';
import { $getOrCreateChildList } from '#client/editor/outline/list-structure';
import { editorConfig } from '#client/editor/runtime/config';
import { $getNoteId, noteIdState } from '#client/editor/runtime/note-ids/note-id-state';
import { $applyTree, bodyText, noteText } from './apply';
import { $readTree } from './read';
import { isSpace, normalizeRuns, trim, trimEnd, trimRuns, trimStart } from './runs';
import * as Y from 'yjs';
import type { Document, OutlineNote, Run, TreeNote } from './tree';
import { applyTree, readTree, saveTree } from './yjs';

const text = (value: string, ...marks: Extract<Run, { kind: 'text' }>['marks']): Run => ({ kind: 'text', text: value, marks });

function note(runs: Run[] | string, fields: Partial<OutlineNote> = {}): OutlineNote {
  return {
    kind: 'outline',
    marker: { kind: 'bullet' },
    checkbox: null,
    name: null,
    runs: typeof runs === 'string' ? [text(runs)] : runs,
    id: null,
    cacheId: null,
    children: [],
    ...fields,
  };
}

const withoutCacheIds = (value: unknown): unknown => JSON.parse(JSON.stringify(value, (key, entry: unknown) => (key === 'cacheId' ? undefined : entry)));

function opened(tree: Document): Y.Doc {
  const doc = new Y.Doc();
  applyTree(doc, tree);
  return doc;
}

function findNoteOrNull(notes: readonly TreeNote[], wanted: string): OutlineNote | null {
  for (const candidate of notes) {
    if (candidate.kind !== 'outline') continue;
    const first = candidate.runs[0];
    if (first?.kind === 'text' && first.text === wanted) return candidate;
    const nested = findNoteOrNull(candidate.children, wanted);
    if (nested) return nested;
  }
  return null;
}

function findNote(notes: readonly TreeNote[], wanted: string): OutlineNote {
  const found = findNoteOrNull(notes, wanted);
  if (!found) throw new Error(`No note reads ${wanted}`);
  return found;
}

function updatesDuring(doc: Y.Doc, run: () => void): number {
  let updates = 0;
  const count = () => { updates += 1; };
  doc.on('update', count);
  run();
  doc.off('update', count);
  return updates;
}

function retext(tree: Document, from: string, to: string): Document {
  const copy = structuredClone(tree);
  findNote(copy.children, from).runs = [text(to)];
  return copy;
}

describe('the outline tree', () => {
  // The same fixture checks Python's reader and writer against this tree (test_text_format.py).
  it('reads back the shared tree after applying it to an empty document', () => {
    const tree = JSON.parse(readFileSync('tests/fixtures/outline-tree/document.json', 'utf8')) as Document;

    expect(withoutCacheIds(readTree(opened(tree)))).toEqual(withoutCacheIds(tree));
  });

  it('gives each created note a cache ID, using the ID its text holds when it has one', () => {
    const read = readTree(opened({ id: null, children: [note('a', { id: 'k3x9' }), note('b')] }));
    const [first, second] = read.children as OutlineNote[];

    expect(first!.cacheId).toBe('k3x9');
    expect(second!.cacheId).toMatch(/^[a-z\d]{10}$/i);
  });

  it('throws for a state that doesn\'t load whole, even where the editor reports errors and reads on', () => {
    const report = vi.spyOn(editorConfig, 'onError').mockImplementation(() => {});
    try {
      const doc = opened({ id: null, children: [note('a'), note('b')] });
      const list = doc.get('root-v2', Y.XmlElement).toArray()[0] as Y.XmlElement;
      (list.toArray()[1] as Y.XmlElement).insert(1, [new Y.XmlElement('unknown')]);

      expect(() => readTree(doc)).toThrow('not registered');
      expect(() => saveTree(doc)).toThrow('not registered');
      expect(() => applyTree(doc, { id: null, children: [note('a')] })).toThrow('not registered');
    } finally {
      report.mockRestore();
    }
  });

  it('writes nothing when applying the tree a document already holds', () => {
    const doc = opened({ id: null, children: [note('a', { children: [note([text('b', 'bold'), text(' c')])] }), note('d')] });
    const tree = readTree(doc);

    expect(updatesDuring(doc, () => applyTree(doc, tree))).toBe(0);
  });

  it('keeps whitespace typed at a note\'s edges when the tree differs from it only there', () => {
    const doc = opened({ id: null, children: [note('abc')] });
    const tree = readTree(doc);
    const typed = structuredClone(tree);
    (typed.children[0] as OutlineNote).runs = [text('abc ')];
    applyTree(doc, typed);
    const plain = Y.encodeStateAsUpdate(doc);

    expect(updatesDuring(doc, () => applyTree(doc, tree))).toBe(0);
    expect(Y.encodeStateAsUpdate(doc)).toEqual(plain);
  });

  it('matches notes by cache ID, moving, updating, deleting and creating as the tree says', () => {
    const doc = opened({ id: null, children: [note('a', { children: [note('b')] }), note('c'), note('gone')] });
    const before = readTree(doc);
    const a = findNote(before.children, 'a');
    const b = findNote(before.children, 'b');
    const c = findNote(before.children, 'c');

    applyTree(doc, {
      id: null,
      children: [
        { ...c, runs: [text('c changed')] },
        { ...b, children: [{ ...a, children: [] }] },
        note('new'),
      ],
    });
    const after = readTree(doc);

    expect(withoutCacheIds(after)).toEqual(withoutCacheIds({
      id: null,
      children: [note('c changed'), note('b', { children: [note('a')] }), note('new')],
    }));
    const [first, second, third] = after.children as OutlineNote[];
    expect([first!.cacheId, second!.cacheId, second!.children[0]!.cacheId]).toEqual([c.cacheId, b.cacheId, a.cacheId]);
    expect([a.cacheId, b.cacheId, c.cacheId]).not.toContain(third!.cacheId);
  });

  it('drops the bodies a tree no longer holds, whether removed or rewritten', () => {
    const body = (line: string): TreeNote => ({ kind: 'body', blocks: [[{ kind: 'text', text: line, marks: [] }]], cacheId: null });
    const doc = opened({ id: null, children: [note('a', { children: [body('old a')] }), note('b', { children: [body('old b')] })] });
    const tree: Document = { id: null, children: [note('a'), note('b', { children: [body('new b')] })] };

    applyTree(doc, tree);

    expect(withoutCacheIds(readTree(doc))).toEqual(withoutCacheIds(tree));
  });

  // A tree read from a file carries no cache IDs.
  const fromFile =(tree: Document): Document => JSON.parse(JSON.stringify(tree, (key, entry: unknown) => (key === 'cacheId' ? null : entry))) as Document;
  const cacheIds = (doc: Y.Doc) => (readTree(doc).children as OutlineNote[]).map((child) => child.cacheId);

  it('keeps the cache IDs of notes a file tree leaves as they were, and gives a changed note a new one', () => {
    const doc = opened({ id: null, children: [note('a'), note('b'), note('c')] });
    const [a, b, c] = cacheIds(doc);

    applyTree(doc, fromFile(retext(readTree(doc), 'b', 'b by agent')));

    const [afterA, afterB, afterC] = cacheIds(doc);
    expect([afterA, afterC]).toEqual([a, c]);
    expect([a, b, c]).not.toContain(afterB);
  });

  it('matches a file tree\'s moved and repeated notes by content, in order', () => {
    const doc = opened({ id: null, children: [note('x'), note('y'), note('x')] });
    const [x1, y, x2] = cacheIds(doc);

    applyTree(doc, fromFile({ id: null, children: [note('y'), note('x'), note('x')] }));

    expect(cacheIds(doc)).toEqual([y, x2, x1]);
  });

  it('matches a note by what it reads as, whatever edge whitespace was typed into it', () => {
    const doc = opened({ id: null, children: [note('abc')] });
    const tree = readTree(doc);
    const typed = structuredClone(tree);
    (typed.children[0] as OutlineNote).runs = [text('abc ')];
    applyTree(doc, typed);

    applyTree(doc, fromFile(tree));

    expect(cacheIds(doc)).toEqual([(tree.children[0] as OutlineNote).cacheId]);
  });

  it('leaves a note the tree names by cache ID to that note, even when another note has its content', () => {
    const doc = opened({ id: null, children: [note('a'), note('p')] });
    const [a, p] = cacheIds(doc);

    applyTree(doc, { id: null, children: [note('a'), note('p', { cacheId: p, children: [note('a', { cacheId: a })] })] });

    const [created, parent] = readTree(doc).children as OutlineNote[];
    expect(parent!.children[0]!.cacheId).toBe(a);
    expect(created!.cacheId).not.toBe(a);
  });

  it('keeps a written ID with its note when a file tree moves and edits that note', () => {
    const doc = opened({ id: null, children: [note('p1', { children: [note('a', { id: 'k3x9' })] }), note('p2')] });

    applyTree(doc, fromFile({ id: null, children: [note('p1'), note('p2', { children: [note('a edited', { id: 'k3x9' })] })] }));

    const [, p2] = readTree(doc).children as OutlineNote[];
    expect(p2!.children[0]).toMatchObject({ cacheId: 'k3x9', id: 'k3x9', runs: [text('a edited')] });
  });

  it('gives an ID two file notes write to the first, dropping the other\'s', () => {
    const doc = opened({ id: null, children: [] });

    applyTree(doc, fromFile({ id: null, children: [note('first', { id: 'k3x9' }), note('second', { id: 'k3x9' })] }));

    const [first, second] = readTree(doc).children as OutlineNote[];
    expect(first).toMatchObject({ cacheId: 'k3x9', id: 'k3x9' });
    expect(second!.id).toBeNull();
    expect(second!.cacheId).not.toBe('k3x9');
  });

  it('gives an ID two file notes write to the first in document order, whoever held it before', () => {
    for (const before of [[note('held', { id: 'k3x9' })], []]) {
      const doc = opened({ id: null, children: before });

      applyTree(doc, fromFile({ id: null, children: [note('p', { children: [note('first', { id: 'k3x9' })] }), note('second', { id: 'k3x9' })] }));

      const [p, second] = readTree(doc).children as OutlineNote[];
      expect(p!.children[0]).toMatchObject({ cacheId: 'k3x9', id: 'k3x9' });
      expect(second!.id).toBeNull();
    }
  });

  it('returns the state it read from when saving', () => {
    const doc = opened({ id: null, children: [note('a')] });
    const { tree, state } = saveTree(doc);
    const copy = new Y.Doc();
    Y.applyUpdate(copy, state);

    expect(readTree(copy)).toEqual(tree);
  });
});

function inOrder(notes: readonly TreeNote[]): TreeNote[] {
  return notes.flatMap((child) => [child, ...(child.kind === 'outline' ? inOrder(child.children) : [])]);
}

// The same cases check Python's matching (test_outline_tree.py).
describe('matching a read tree to a document', () => {
  interface MatchCase { name: string; base: string; read: string; documentId?: string; takes: (number | null)[] }
  const cases = parse(readFileSync('tests/fixtures/outline-tree/match.yaml', 'utf8')) as MatchCase[];

  it.each(cases)('$name', ({ base, read, documentId, takes }) => {
    const tree = readTestDocument(base).document;
    inOrder(tree.children).forEach((child, index) => {
      child.cacheId = (child.kind === 'outline' && child.id) || `n${index}`;
    });
    const doc = opened(tree);
    const ids = inOrder(readTree(doc).children).map((child) => child.cacheId);

    applyTree(doc, { ...readTestDocument(read).document, id: documentId ?? null });

    const taken = inOrder(readTree(doc).children).map((child) => ids.indexOf(child.cacheId));
    expect(taken.map((index) => (index === -1 ? null : index))).toEqual(takes);
  });
});

// The same cases check Python's editor_text (test_text_format.py).
describe('the text the editor shows', () => {
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const label = (date: string) => {
    const [year, month, day] = date.split('-').map(Number);
    return `${day} ${MONTHS[month! - 1]} ${year}`;
  };
  const cases = parse(readFileSync('tests/fixtures/outline-tree/text.yaml', 'utf8')) as Array<{ note: TreeNote; text: string }>;

  it.each(cases)('reads $text', ({ note, text }) => {
    expect(note.kind === 'body' ? bodyText(note.blocks, label) : noteText(note.name, note.runs, label)).toBe(text);
  });
});

// The same cases check Python's reader (test_text_format.py).
describe('normalizing runs', () => {
  const cases = JSON.parse(readFileSync('tests/fixtures/outline-tree/runs.json', 'utf8')) as Array<{ runs: Run[]; normalized: Run[] }>;

  it.each(cases)('normalizes $runs', ({ runs, normalized }) => {
    expect(trimRuns(normalizeRuns(runs))).toEqual(normalized);
  });

  it('trims the format\'s whitespace and keeps U+FEFF, as JavaScript\'s trim does but for U+FEFF', () => {
    const chars = Array.from({ length: 0x10000 }, (_, code) => String.fromCharCode(code));
    expect(chars.filter((char) => char.trim() === '')).toEqual([...chars.filter(isSpace), '\uFEFF']);
    expect(trim(' \uFEFF\u3000a\u3000\uFEFF ')).toBe('\uFEFF\u3000a\u3000\uFEFF');
    expect([trimStart('\u3000\uFEFFa '), trimEnd(' a\uFEFF\u3000')]).toEqual(['\uFEFFa ', ' a\uFEFF']);
  });
});

describe('applying to an editor', () => {
  function editorWith(tree: Document) {
    const editor = createEditor(editorConfig);
    editor.update(() => $applyTree(tree), { discrete: true });
    return editor;
  }
  function $item(cacheId: string): ListItemNode {
    const pending: LexicalNode[] = [$getRoot()];
    for (let node = pending.pop(); node; node = pending.pop()) {
      if ($isListItemNode(node) && $getNoteId(node) === cacheId) return node;
      if ($isElementNode(node)) pending.push(...node.getChildren());
    }
    throw new Error(`No note holds ${cacheId}`);
  }

  it('reads a note typed as a property line as its text', () => {
    const editor = editorWith({ id: null, children: [note('placeholder')] });
    const cacheId = (editor.getEditorState().read($readTree).children[0] as OutlineNote).cacheId!;
    editor.update(() => {
      const typed = $item(cacheId).getFirstChild();
      if ($isTextNode(typed)) typed.setTextContent('id:: x');
    }, { discrete: true });

    expect(withoutCacheIds(editor.getEditorState().read($readTree))).toEqual(withoutCacheIds({ id: null, children: [note('id:: x')] }));
  });

  it('rewrites the marker of a note shared with the read tree that lands after a numbered note', () => {
    const editor = editorWith({ id: null, children: [note('x', { marker: { kind: 'number', start: 1 } }), note('y', { marker: { kind: 'number', start: null } })] });
    let swapped: Document | undefined;

    editor.update(() => {
      const base = $readTree();
      swapped = { id: null, children: [base.children[1]!, base.children[0]!] };
      $applyTree(swapped, base);
    }, { discrete: true });

    expect(editor.getEditorState().read($readTree)).toEqual(swapped);
  });

  it('deletes every note the tree doesn\'t hold, including a second holder of a cache ID', () => {
    const editor = editorWith({ id: null, children: [note('first'), note('second')] });
    const [first, second] = editor.getEditorState().read($readTree).children as OutlineNote[];
    editor.update(() => $setState($item(second!.cacheId!), noteIdState, first!.cacheId!), { discrete: true });

    editor.update(() => $applyTree({ id: null, children: [first!] }), { discrete: true });

    expect(editor.getEditorState().read($readTree)).toEqual({ id: null, children: [first] });
  });

  it('keeps a shared cache ID on the first note holding it and renews the others', () => {
    const editor = editorWith({ id: null, children: [note('first'), note('second')] });
    const tree = editor.getEditorState().read($readTree);
    const [first, second] = tree.children as OutlineNote[];
    editor.update(() => $setState($item(second!.cacheId!), noteIdState, first!.cacheId!), { discrete: true });

    editor.update(() => $applyTree({ id: null, children: [note('first'), note('second')] }), { discrete: true });

    const ids = (editor.getEditorState().read($readTree).children as OutlineNote[]).map((child) => child.cacheId);
    expect(ids[0]).toBe(first!.cacheId);
    expect(ids[1]).not.toBe(first!.cacheId);
  });

  it('keeps both notes that shared a cache ID, the ID going to the one writing it', () => {
    const editor = editorWith({ id: null, children: [note('first'), note('second', { id: 'k3x9' })] });
    const [first] = editor.getEditorState().read($readTree).children as OutlineNote[];
    editor.update(() => {
      $setNoteFolded($item('k3x9'), true);
      $setState($item(first!.cacheId!), noteIdState, 'k3x9');
    }, { discrete: true });

    editor.update(() => $applyTree({ id: null, children: [note('first', { cacheId: 'k3x9' }), note('second', { cacheId: 'k3x9', id: 'k3x9' })] }), { discrete: true });

    const [afterFirst, afterSecond] = editor.getEditorState().read($readTree).children as OutlineNote[];
    expect(afterSecond).toMatchObject({ cacheId: 'k3x9', id: 'k3x9' });
    expect(afterFirst!.cacheId).not.toBe('k3x9');
    expect(editor.getEditorState().read(() => $isNoteFolded($item('k3x9')))).toBe(true);
  });

  it('never gives a note the document\'s ID as its cache ID', () => {
    const editor = editorWith({ id: null, children: [note('first')] });

    editor.update(() => $applyTree({ id: 'k3x9', children: [note('second', { cacheId: 'k3x9' })] }), { discrete: true });

    const [created] = editor.getEditorState().read($readTree).children as OutlineNote[];
    expect(created!.cacheId).not.toBe('k3x9');
  });

  it('gives a note created twice from one cache ID a fresh one the second time', () => {
    const editor = editorWith({ id: null, children: [note('a', { cacheId: 'same' }), note('b', { cacheId: 'same' })] });
    const [a, b] = editor.getEditorState().read($readTree).children as OutlineNote[];

    expect(a!.cacheId).toBe('same');
    expect(b!.cacheId).not.toBe('same');
  });

  it('reads notes nested under a body as the notes after it', () => {
    const editor = editorWith({ id: null, children: [{ kind: 'body', blocks: [[{ kind: 'text', text: 'text', marks: [] }]], cacheId: null }, note('under')] });
    const [body, under] = editor.getEditorState().read($readTree).children;
    editor.update(() => {
      const nested = $getOrCreateChildList($item(body!.cacheId!));
      nested.append($item(under!.cacheId!));
    }, { discrete: true });

    expect(withoutCacheIds(editor.getEditorState().read($readTree))).toEqual(withoutCacheIds({
      id: null, children: [{ kind: 'body', blocks: [[{ kind: 'text', text: 'text', marks: [] }]], cacheId: null }, note('under')],
    }));
  });

  it('reads a line break in a note\'s text as a space', () => {
    const editor = editorWith({ id: null, children: [note('placeholder')] });
    const cacheId = editor.getEditorState().read($readTree).children[0]!.cacheId!;
    editor.update(() => {
      $item(cacheId).clear().append($createTextNode('a'), $createLineBreakNode(), $createTextNode('b'));
    }, { discrete: true });

    expect(withoutCacheIds(editor.getEditorState().read($readTree))).toEqual(withoutCacheIds({ id: null, children: [note('a b')] }));
  });

  it('reads a body paragraph\'s line breaks as the hard breaks its written text reads back as', () => {
    const editor = editorWith({ id: null, children: [{ kind: 'body', blocks: [[text('placeholder')]], cacheId: null }] });
    const cacheId = editor.getEditorState().read($readTree).children[0]!.cacheId!;
    editor.update(() => {
      const link = $createLinkNode('https://example.test').append($createTextNode('b'), $createLineBreakNode(), $createTextNode('c'));
      $item(cacheId).clear().append(
        $createTextNode('a'), $createLineBreakNode(), $createTextNode('  - x'), $createLineBreakNode(), link, $createLineBreakNode(),
      );
    }, { discrete: true });

    expect(withoutCacheIds(editor.getEditorState().read($readTree))).toEqual(withoutCacheIds({
      id: null,
      children: [{
        kind: 'body',
        blocks: [[text('a'), { kind: 'break' }, text('- x'), { kind: 'break' }, { kind: 'link', href: 'https://example.test', runs: [text('b c')] }]],
        cacheId: null,
      }],
    }));
  });

  // Both text format readers read the same body from its text (tests/fixtures/outline-tree/read.yaml).
  it('keeps a body line\'s whitespace outside the format\'s set, and other spaces after a hard break', () => {
    const editor = editorWith({ id: null, children: [{ kind: 'body', blocks: [[text('placeholder')]], cacheId: null }] });
    const cacheId = editor.getEditorState().read($readTree).children[0]!.cacheId!;
    editor.update(() => {
      $item(cacheId).clear().append(
        $createTextNode('a'), $createLineBreakNode(), $createTextNode('\u3000b'), $createLineBreakNode(),
        $createTextNode('\uFEFF'), $createLineBreakNode(), $createTextNode('c'),
      );
    }, { discrete: true });

    const [body] = editor.getEditorState().read($readTree).children;
    expect(body?.kind === 'body' && body.blocks).toEqual([
      [text('a'), { kind: 'break' }, text('\u3000b'), { kind: 'break' }, text('\uFEFF'), { kind: 'break' }, text('c')],
    ]);
  });

  // Both text format readers read the same notes from their text (test_text_format.py, tests/fixtures/outline-tree/read.yaml).
  it('keeps a verbatim line\'s whitespace outside spaces and tabs, and a name holding a mark and a run of spaces', () => {
    const tree: Document = {
      id: null,
      children: [note([{ kind: 'verbatim', text: 'a\\\n\u3000b' }]), note('c', { name: 'Zoe\u0308  2' })],
    };
    const editor = editorWith(tree);

    expect(withoutCacheIds(editor.getEditorState().read($readTree))).toEqual(withoutCacheIds(tree));
  });

  // Both text format readers read the same note from its text (tests/fixtures/outline-tree/read.yaml).
  it('joins a verbatim note\'s lines when none ends in a hard break', () => {
    const editor = editorWith({ id: null, children: [note([{ kind: 'verbatim', text: '<http://x>\\\\\n\u3000b \n\tc' }])] });

    expect(withoutCacheIds(editor.getEditorState().read($readTree))).toEqual(withoutCacheIds({
      id: null,
      children: [note([{ kind: 'verbatim', text: '<http://x>\\\\ \u3000b  c' }])],
    }));
  });

  it('gives a written ID to the note writing it, renewing the note that held it only as its cache ID', () => {
    const editor = editorWith({ id: null, children: [note('cached', { cacheId: 'abc' })] });
    editor.update(() => $setNoteFolded($item('abc'), true), { discrete: true });
    const tree = { id: null, children: [note('cached'), note('claims', { id: 'abc' })] };

    editor.update(() => $applyTree(tree), { discrete: true });

    const [cached, claims] = editor.getEditorState().read($readTree).children as OutlineNote[];
    expect(claims).toMatchObject({ cacheId: 'abc', id: 'abc' });
    expect(cached!.cacheId).not.toBe('abc');
    expect(editor.getEditorState().read(() => [$isNoteFolded($item(cached!.cacheId!)), $isNoteFolded($item('abc'))])).toEqual([true, false]);
  });

  it('keeps the fold state of a note it moves and changes', () => {
    const editor = editorWith({ id: null, children: [note('a', { children: [note('x')] }), note('b')] });
    const before = editor.getEditorState().read($readTree);
    const [a, b] = before.children as OutlineNote[];
    editor.update(() => $setNoteFolded($item(a!.cacheId!), true), { discrete: true });

    editor.update(() => $applyTree({ id: null, children: [b!, { ...a!, runs: [text('a changed')] }] }), { discrete: true });

    expect(editor.getEditorState().read(() => $isNoteFolded($item(a!.cacheId!)))).toBe(true);
  });

  it('keeps whitespace typed at a note\'s edge while applying a change elsewhere in it', () => {
    const editor = editorWith({ id: null, children: [note('abc')] });
    const tree = editor.getEditorState().read($readTree);
    const cacheId = (tree.children[0] as OutlineNote).cacheId!;
    editor.update(() => {
      const typed = $item(cacheId).getFirstChild();
      if ($isTextNode(typed)) typed.setTextContent('abc ');
    }, { discrete: true });

    editor.update(() => $applyTree(retext(tree, 'abc', 'xbc')), { discrete: true });

    expect(editor.getEditorState().read(() => $item(cacheId).getTextContent())).toBe('xbc ');
  });

  it('keeps a link\'s leading space as its text while applying a change elsewhere in the note', () => {
    const linked = (value: string): OutlineNote => note([{ kind: 'link', href: 'https://example.test', runs: [text(' foo')] }, text(value)]);
    const editor = editorWith({ id: null, children: [linked(' bar')] });
    const cacheId = (editor.getEditorState().read($readTree).children[0] as OutlineNote).cacheId!;

    editor.update(() => $applyTree({ id: null, children: [{ ...linked(' baz'), cacheId }] }), { discrete: true });

    expect(editor.getEditorState().read(() => $item(cacheId).getTextContent())).toBe(' foo baz');
  });

  it('replaces content that holds no text, such as an empty link', () => {
    const editor = editorWith({ id: null, children: [note('a')] });
    const tree = editor.getEditorState().read($readTree);
    const cacheId = (tree.children[0] as OutlineNote).cacheId!;
    editor.update(() => $item(cacheId).clear().append($createLinkNode('https://example.test')), { discrete: true });

    editor.update(() => $applyTree(tree), { discrete: true });

    expect(withoutCacheIds(editor.getEditorState().read($readTree))).toEqual(withoutCacheIds({ id: null, children: [note('a')] }));
  });
});

describe('applying changed text', () => {
  function peers(tree: Document): [Y.Doc, Y.Doc] {
    const a = opened(tree);
    const b = new Y.Doc();
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
    return [a, b];
  }
  const exchange = (a: Y.Doc, b: Y.Doc) => {
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a, Y.encodeStateVector(b)));
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b, Y.encodeStateVector(a)));
  };
  const runsOf = (doc: Y.Doc) => (readTree(doc).children[0] as OutlineNote).runs;

  it('writes only the characters that changed', () => {
    const doc = opened({ id: null, children: [note('a long note whose text mostly stays')] });
    const changes: unknown[] = [];
    doc.get('root-v2', Y.XmlElement).observeDeep((events) => {
      for (const event of events) changes.push(event.delta);
    });
    applyTree(doc, retext(readTree(doc), 'a long note whose text mostly stays', 'a long note whose text still mostly stays'));

    expect(changes).toEqual([[{ retain: 23 }, { insert: 'still ' }]]);
  });

  // Bindings other than V2 rewrite a replaced text node whole, so Apply edits the nodes in place.
  it('edits the existing text node in place, leaving untouched nodes as they are', () => {
    const editor = createEditor(editorConfig);
    const textKeys = () => editor.getEditorState().read(() => {
      const keys: string[] = [];
      const visit = (node: LexicalNode) => {
        if (node.getType() === 'text') keys.push(`${node.getKey()}:${node.getTextContent()}`);
        if ($isElementNode(node)) node.getChildren().forEach(visit);
      };
      visit($getRoot());
      return keys;
    });
    editor.update(() => $applyTree({ id: null, children: [note([text('one '), text('two', 'bold'), text(' three')])] }), { discrete: true });
    const [one, two, three] = textKeys().map((entry) => entry.split(':')[0]);
    const tree = editor.getEditorState().read($readTree);
    (tree.children[0] as OutlineNote).runs = [text('one '), text('two', 'bold'), text(' three and four')];
    editor.update(() => $applyTree(tree), { discrete: true });

    expect(textKeys()).toEqual([`${one}:one `, `${two}:two`, `${three}: three and four`]);
  });

  it('keeps a peer\'s concurrent typing elsewhere in the note', () => {
    const [a, b] = peers({ id: null, children: [note('start middle end')] });
    const tree = readTree(a);
    applyTree(a, retext(tree, 'start middle end', 'START middle end'));
    applyTree(b, retext(tree, 'start middle end', 'start middle end!'));
    exchange(a, b);

    expect(runsOf(a)).toEqual([text('START middle end!')]);
  });

  it('changes formatting without touching the note\'s other text', () => {
    const [a, b] = peers({ id: null, children: [note('one two three')] });
    const tree = readTree(a);
    const bolded = structuredClone(tree);
    (bolded.children[0] as OutlineNote).runs = [text('one '), text('two', 'bold'), text(' three')];
    applyTree(a, bolded);
    applyTree(b, retext(tree, 'one two three', 'one two three four'));
    exchange(a, b);

    expect(runsOf(a)).toEqual([text('one '), text('two', 'bold'), text(' three four')]);
  });
});
