import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { $createListItemNode, $createListNode } from '@lexical/list';
import { $createTextNode, $getRoot, createEditor } from 'lexical';
import { describe, expect, it } from 'vitest';
import { $setNoteCheckedRaw } from '#client/editor/features/list-types/checked-state';
import { $addNoteBody } from '#client/editor/features/note-body/note-body-ops';
import { $getOrCreateChildList } from '#client/editor/outline/list-structure';
import { editorConfig } from '#client/editor/runtime/config';
import { createAccountFixture } from '#tests-common/account-fixture';
import { createFixtureDocuments } from '#tools/fixture-document';
import { COLLAB_LONG_TIMEOUT_MS } from './_support/timeouts';

const execute = promisify(execFile);

/** An editor document as the editor stores notes today: list types, checked state and a body. */
function legacyContent() {
  const editor = createEditor(editorConfig);
  editor.update(() => {
    const note = (text: string) => $createListItemNode().append($createTextNode(text));
    const checked = note('checked');
    $setNoteCheckedRaw(checked, true);
    const bodied = note('with a body');
    const tasks = note('tasks');
    $getRoot().clear().append($createListNode('bullet').append(note('open'), checked, bodied, tasks));
    $addNoteBody(bodied).append($createTextNode('the body'));
    const done = note('done');
    $setNoteCheckedRaw(done, true);
    const checklist = $getOrCreateChildList(tasks);
    checklist.setListType('check');
    checklist.append(note('todo'), done);
  }, { discrete: true });
  return editor.getEditorState().toJSON();
}

interface ManifestEntry { id: string; text: string | null; readsBack: boolean; unhandled: Record<string, number> }

describe('exporting editor documents', { timeout: COLLAB_LONG_TIMEOUT_MS }, () => {
  it('writes each stored editor document as text, with the notes the editor shows', async () => {
    const accounts = await createAccountFixture();
    const [id] = await createFixtureDocuments([{ email: accounts.owner.email, title: 'Legacy', content: legacyContent() }]);
    const directory = await mkdtemp(join(tmpdir(), 'remdo-export-'));
    const output = join(directory, 'export');
    try {
      // Other suites' documents share the database, and any of them may not export whole.
      await execute('./tools/django.sh', ['export_editor_documents', output]).catch(() => null);

      const { documents } = JSON.parse(await readFile(join(output, 'manifest.json'), 'utf8')) as { documents: ManifestEntry[] };
      const entry = documents.find((document) => document.id === id)!;
      expect(entry.readsBack).toBe(true);
      expect(entry.unhandled).toEqual({});
      expect(await readFile(join(output, entry.text!), 'utf8')).toBe('- open\n- [x] checked\n- with a body\n    > the body\n- tasks\n    - [ ] todo\n    - [x] done\n');
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
