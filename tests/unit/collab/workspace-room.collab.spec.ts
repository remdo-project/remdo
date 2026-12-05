import assert from 'node:assert';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { HocuspocusProvider } from '@hocuspocus/provider';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { config } from '#config';
import { requestPersistence } from '#collaboration/persistence-barrier';
import { asCollaborationProviderEvents, createProviderFactory, waitForSync } from '#collaboration/runtime';
import { CollabSession } from '#collaboration/session';
import { resolveApiServerOrigin, resolveCollabServerOrigin } from '#platform/net/origins';
import { workspaceRoom } from '#platform/net/workspace-room';
import type { Document, OutlineNote, TreeNote } from '../../../src/headless/outline-tree/tree';
import { applyTree, readTree } from '../../../src/headless/outline-tree/yjs';
import { createTestAuthAccount } from '#tests-common/auth-account';
import { installAuthenticatedApiFetch } from './_support/auth';
import { call, createWorkspace, readme } from './_support/workspaces';
import { COLLAB_LONG_TIMEOUT_MS } from './_support/timeouts';

const execute = promisify(execFile);

// Note operations write only text.
async function writeLatin1(workspace: string) {
  await execute('./tools/django.sh', [
    'shell', '--no-imports', '-c',
    `import runpy; runpy.run_path("tests/unit/collab/_support/latin1-readme.py", {"workspace_id": ${JSON.stringify(workspace)}})`,
  ]);
}

async function readNotes(workspace: string) {
  const note = await readme(workspace, 'depth=1');
  const refs = new Map((note.children ?? []).map((child) => [child.text, child.ref]));
  return { version: note.version ?? null, refs };
}

const textOf = (note: TreeNote) => ((note as OutlineNote).runs[0] as { text: string }).text;
const texts = (tree: Document) => tree.children.map(textOf);
const cacheIds = (tree: Document) => (tree.children as OutlineNote[]).map((note) => note.cacheId);

function retext(tree: Document, from: string, to: string): Document {
  const copy = structuredClone(tree);
  const note = copy.children.find((child) => textOf(child) === from) as OutlineNote;
  note.runs = [{ kind: 'text', text: to, marks: [] }];
  return copy;
}

async function open(workspace: string) {
  const { provider, doc } = createProviderFactory({ visibleOrigin: resolveCollabServerOrigin() })(workspaceRoom(workspace), new Map());
  assert(provider instanceof HocuspocusProvider);
  await provider.connect();
  await waitForSync(asCollaborationProviderEvents(provider));
  return {
    doc,
    async persisted() {
      await waitForSync(asCollaborationProviderEvents(provider));
      await requestPersistence(provider);
    },
    close() {
      provider.destroy();
      doc.destroy();
    },
  };
}

describe('workspace rooms', { timeout: COLLAB_LONG_TIMEOUT_MS }, () => {
  let restore: () => void;
  beforeAll(async () => {
    restore = await installAuthenticatedApiFetch(createTestAuthAccount());
  });
  afterAll(() => restore());

  it('load the document from its file and save edits back as its text', async () => {
    const workspace = await createWorkspace('- a\n- b\n');
    const room = await open(workspace);
    try {
      expect(texts(readTree(room.doc))).toEqual(['a', 'b']);

      applyTree(room.doc, retext(readTree(room.doc), 'b', 'b typed'));
      await room.persisted();

      expect((await readme(workspace)).content).toBe('- a\n- b typed\n');
    } finally {
      room.close();
    }
  });

  it('save a deletion-only edit before the persistence barrier resolves', async () => {
    const workspace = await createWorkspace('- a\n- b\n');
    const room = await open(workspace);
    try {
      const tree = readTree(room.doc);
      applyTree(room.doc, { ...tree, children: tree.children.filter((note) => textOf(note) !== 'b') });
      await room.persisted();

      expect((await readme(workspace)).content).toBe('- a\n');
    } finally {
      room.close();
    }
  });

  it('keep the lines of notes a save leaves alone', async () => {
    const file = [
      '* plain',
      '* **bold**  and _italic_ with [a link](https://example.com)',
      '* due [1 Nov 2026](date:2026-11-01)',
      '* Status::  in review',
      '* [X] done',
      '',
      '  an unquoted body',
      '  * child',
      '',
      '1) one',
      '2) two',
      '',
    ].join('\n');
    const workspace = await createWorkspace(file);
    const room = await open(workspace);
    try {
      applyTree(room.doc, retext(readTree(room.doc), 'plain', 'plain typed'));
      await room.persisted();

      expect((await readme(workspace)).content).toBe(file.replace('* plain', '- plain typed'));
    } finally {
      room.close();
    }
  });

  it('open an empty workspace without writing its file', async () => {
    const workspace = await createWorkspace('');
    const room = await open(workspace);
    try {
      await room.persisted();

      expect((await readme(workspace)).version ?? null).toBeNull();
    } finally {
      room.close();
    }
  });

  it('save the state recovered from the file before any client syncs', async () => {
    const workspace = await createWorkspace('- a\n');
    const room = await open(workspace);
    try {
      const response = await fetch(`${resolveApiServerOrigin()}/internal/collaboration/workspaces/${workspace}/content`, {
        headers: { 'X-Remdo-Collaboration-Secret': config.env.COLLAB_INTERNAL_SECRET },
      });
      const loaded = await response.json() as { version: string | null; tree?: unknown };

      expect(loaded.tree).toBeUndefined();
      expect(loaded.version).toBe((await readme(workspace)).version);
    } finally {
      room.close();
    }
  });

  it('keep the cache IDs of notes an outside change to the file leaves alone', async () => {
    const workspace = await createWorkspace('- a\n- b\n- c\n');
    const room = await open(workspace);
    try {
      const before = cacheIds(readTree(room.doc));
      const path = `${workspace}/README.md`;
      await call([{ op: 'setContent', target: path, content: '- a\n- b by agent\n- c\n' }], { [path]: (await readme(workspace)).version ?? null });

      await room.persisted();

      await expect.poll(() => texts(readTree(room.doc))).toEqual(['a', 'b by agent', 'c']);
      const after = cacheIds(readTree(room.doc));
      expect([after[0], after[2]]).toEqual([before[0], before[2]]);
      expect(after[1]).not.toBe(before[1]);
    } finally {
      room.close();
    }
  });

  it('keep the cache IDs of a closed document through an operation by cache-ID reference', async () => {
    const workspace = await createWorkspace('- a\n- b\n');
    const first = await open(workspace);
    let before: (string | null)[];
    try {
      await first.persisted();
      before = cacheIds(readTree(first.doc));
    } finally {
      first.close();
    }
    const { refs } = await readNotes(workspace);
    await call([{ op: 'setText', target: refs.get('- b')!, text: '- b by agent' }]);

    const again = await open(workspace);
    try {
      await expect.poll(() => texts(readTree(again.doc))).toEqual(['a', 'b by agent']);
      expect(cacheIds(readTree(again.doc))).toEqual(before);
    } finally {
      again.close();
    }
  });

  it('open a document never opened before with the cache IDs Read gave its notes', async () => {
    const workspace = await createWorkspace('- a\n- b\n');
    const read = await readNotes(workspace);
    const path = `${workspace}/README.md`;
    await call([{ op: 'setContent', target: path, content: '- new\n- a\n- b\n' }], { [path]: read.version });

    const room = await open(workspace);
    try {
      await room.persisted();
      const { refs } = await readNotes(workspace);

      expect([refs.get('- a'), refs.get('- b')]).toEqual([read.refs.get('- a'), read.refs.get('- b')]);
    } finally {
      room.close();
    }
  });

  it('merge a note operation into an open room at once, keeping what its clients typed', async () => {
    const workspace = await createWorkspace('- a\n- b\n- c\n');
    const first = await open(workspace);
    const second = await open(workspace);
    try {
      const { refs } = await readNotes(workspace);
      applyTree(first.doc, retext(readTree(first.doc), 'a', 'a by first'));
      applyTree(second.doc, retext(readTree(second.doc), 'c', 'c by second'));

      await call([{ op: 'setText', target: refs.get('- b')!, text: '- b by agent' }]);

      const merged = ['a by first', 'b by agent', 'c by second'];
      await expect.poll(() => texts(readTree(first.doc))).toEqual(merged);
      await expect.poll(() => texts(readTree(second.doc))).toEqual(merged);
      await first.persisted();
      await second.persisted();
      expect((await readme(workspace)).content).toBe('- a by first\n- b by agent\n- c by second\n');
    } finally {
      first.close();
      second.close();
    }
  });

  it('apply an operation stating no version to the document a room saved and typed into since its read', async () => {
    const workspace = await createWorkspace('- a\n- b\n- c\n');
    const room = await open(workspace);
    try {
      const { refs } = await readNotes(workspace);
      applyTree(room.doc, retext(readTree(room.doc), 'a', 'a saved'));
      await room.persisted();
      applyTree(room.doc, retext(readTree(room.doc), 'c', 'c typed'));

      await call([{ op: 'setText', target: refs.get('- b')!, text: '- b by agent' }]);

      await expect.poll(() => texts(readTree(room.doc))).toEqual(['a saved', 'b by agent', 'c typed']);
      await room.persisted();
      expect((await readme(workspace)).content).toBe('- a saved\n- b by agent\n- c typed\n');
    } finally {
      room.close();
    }
  });

  it('merge inserted, deleted and moved notes into an open room, keeping what was typed', async () => {
    const workspace = await createWorkspace('- a\n- b\n- c\n');
    const room = await open(workspace);
    try {
      const { refs } = await readNotes(workspace);
      applyTree(room.doc, retext(readTree(room.doc), 'a', 'a typed'));
      const path = `${workspace}/README.md`;

      await call([
        { op: 'insert', parent: path, text: '- d\n' },
        { op: 'delete', target: refs.get('- b')! },
      ]);

      await expect.poll(() => texts(readTree(room.doc))).toEqual(['a typed', 'c', 'd']);
      await room.persisted();
      const [, moved] = cacheIds(readTree(room.doc));
      await call([{ op: 'move', target: refs.get('- c')!, parent: path, position: 'first' }]);

      await expect.poll(() => texts(readTree(room.doc))).toEqual(['c', 'a typed', 'd']);
      expect(cacheIds(readTree(room.doc))[0]).toBe(moved);
      expect((await readme(workspace)).content).toBe('- c\n- a typed\n- d\n');
    } finally {
      room.close();
    }
  });

  it('keep the cache ID of a note an operation edits in an open room', async () => {
    const workspace = await createWorkspace('- a\n- b\n');
    const room = await open(workspace);
    try {
      const before = cacheIds(readTree(room.doc));
      const { refs } = await readNotes(workspace);
      await call([{ op: 'setText', target: refs.get('- b')!, text: '- b by agent' }]);

      await expect.poll(() => texts(readTree(room.doc))).toEqual(['a', 'b by agent']);
      expect(cacheIds(readTree(room.doc))).toEqual(before);
    } finally {
      room.close();
    }
  });

  it('take Set content behind an open room, keeping what was typed in notes it leaves alone', async () => {
    const workspace = await createWorkspace('- a\n- b\n');
    const room = await open(workspace);
    try {
      applyTree(room.doc, retext(readTree(room.doc), 'a', 'a typed'));
      const path = `${workspace}/README.md`;
      await call([{ op: 'setContent', target: path, content: '- a\n- b\n- agent\n' }], { [path]: (await readme(workspace)).version ?? null });

      await expect.poll(() => texts(readTree(room.doc))).toEqual(['a typed', 'b', 'agent']);
      await room.persisted();
      expect((await readme(workspace)).content).toBe('- a typed\n- b\n- agent\n');
    } finally {
      room.close();
    }
  });

  it('stop a client opening a document whose file isn\'t UTF-8, saying it can\'t open', async () => {
    const workspace = await createWorkspace('- a\n');
    await writeLatin1(workspace);
    const session = new CollabSession({
      enabled: true,
      docId: workspace,
      room: workspaceRoom(workspace),
      providerFactory: createProviderFactory({ visibleOrigin: resolveCollabServerOrigin() }),
    });
    const docs = new Map();
    session.attach(docs);
    try {
      void (session.getProvider() as unknown as { connect: () => Promise<void> }).connect();

      await expect.poll(() => session.snapshot().denial).toBe('load-refused');
      expect(session.snapshot().connectionStatus).toBe('error');
    } finally {
      session.destroy();
    }
  });
});
