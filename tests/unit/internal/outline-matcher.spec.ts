import { config } from '#config';
import { describe, expect, it } from 'vitest';
import { selectStructuralNotes, meta, setRawNoteCheckedState } from '#tests';
import { $getNoteId } from '#client/editor/runtime/note-ids/note-id-state';
import { $outlineItems } from '#tests-common/test-document';
import { listFixtureNames, readFixtureMarkdown } from '#tools/fixtures';

// Editor documents don't yet hold `note:` links, and a collaborating editor stores formatted text
// unlike a fresh one applying the same tree.
const UNHELD = new Set(['editor-showcase', 'large', 'links', ...(config.env.COLLAB_ENABLED ? ['formatted'] : [])]);

describe('toMatchOutline smoke coverage', async () => {
  for (const fixture of await listFixtureNames()) {
    const markdown = await readFixtureMarkdown(fixture);
    const test = UNHELD.has(fixture) ? it.fails : it;
    test(`loads ${fixture} as its test document describes`, meta({ fixture }), async ({ remdo }) => {
      expect(remdo).toMatchDocument(markdown);
    });
  }

  it('names the notes a test starts from, even an empty first note', meta({ document: '-\n- a\n- a' }), ({ remdo }) => {
    expect(remdo.validate(() => $outlineItems().map(({ item }) => $getNoteId(item)))).toEqual(['n1', 'a', 'n2']);
  });

  it('surfaces expected vs received outline when the matcher fails', meta({ fixture: 'flat' }), async ({ remdo }) => {
    expect(() => {
      expect(remdo).toMatchOutline(`
        - wrong label
      `);
    }).toThrow(/differs from the expected Markdown[\s\S]*wrong label[\s\S]*note3/u);
  });

  it('matches selection-only expectations', meta({ fixture: 'tree-complex' }), async ({ remdo }) => {
    await selectStructuralNotes(remdo, 'note2', 'note3');

    expect(remdo).toMatchSelection({ state: 'structural', notes: ['note2', 'note3'] });
  });

  it('matches checked state strictly', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await setRawNoteCheckedState(remdo, 'note1', true);
    await setRawNoteCheckedState(remdo, 'note2', false);

    expect(remdo).toMatchOutline(`
      - [x] note1
      - [ ] note2
      - note3
    `);
    expect(() => {
      expect(remdo).toMatchOutline(`
        - note1
        - note2
        - note3
      `);
    }).toThrow(/differs from the expected Markdown/u);
    expect(() => {
      expect(remdo).toMatchOutline(`
        - [x] note1
        - [x] note2
        - note3
      `);
    }).toThrow(/differs from the expected Markdown/u);
  });

  it('compares the IDs an expectation declares', meta({ fixture: 'flat' }), async ({ remdo }) => {
    expect(remdo).toMatchOutline(`
      - note1
          - id:: note1
      - note2
      - note3
    `);
    expect(() => {
      expect(remdo).toMatchOutline(`
        - note1
            - id:: other
        - note2
        - note3
      `);
    }).toThrow(/differs from the expected Markdown/u);
  });

  it('reports selection mismatches', meta({ fixture: 'tree-complex' }), async ({ remdo }) => {
    await selectStructuralNotes(remdo, 'note2', 'note3');

    expect(() => {
      expect(remdo).toMatchSelection({ state: 'structural', notes: ['note5'] });
    }).toThrow(/Selections differ/);
  });
});
