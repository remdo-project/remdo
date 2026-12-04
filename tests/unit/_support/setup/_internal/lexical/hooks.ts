import { config } from '#config';
import { afterEach, aroundEach } from 'vitest';
import type { TestContext } from 'vitest';
import type { SerializedEditorState } from 'lexical';
import { readFixtureMarkdown } from '#tools/fixtures';
import { installAuthenticatedApiFetch } from '../../../../collab/_support/auth';
import { createTestWorkspace } from '../../../../collab/_support/workspaces';
import { renderRemdoEditor } from '../../../../collab/_support/render-editor';
import { $startTestDocument } from '#tests-common/test-document';
import { setExpectedConsoleIssues } from '../assertions/console-allowlist';

interface Start {
  fixture?: string;
  editorState?: SerializedEditorState;
  document?: string;
  fixtureOptions?: { skipSchemaValidationOnce?: boolean };
}

async function applyStart(remdo: TestContext['remdo'], { fixture, editorState, document, fixtureOptions }: Start): Promise<void> {
  const source = fixture === undefined ? document : await readFixtureMarkdown(fixture);
  if (source !== undefined) {
    await remdo.mutate(() => $startTestDocument(source));
  } else {
    await remdo._bridge.applySerializedState(JSON.stringify(editorState), fixtureOptions);
  }
  await remdo.waitForSynced();
}

aroundEach<TestContext>(async (run, ctx) => {
  const cleanupFetch = config.env.COLLAB_ENABLED ? await installAuthenticatedApiFetch() : () => {};
  try {
    const meta = ctx.task.meta;
    const starts = [meta.fixture, meta.editorState, meta.document].filter((start) => start !== undefined);
    if (starts.length > 1) throw new Error('A test starts from one fixture or document.');
    const start: Start = {
      fixture: meta.fixture,
      editorState: meta.editorState,
      document: meta.document,
      fixtureOptions: meta.fixtureSchemaBypass ? { skipSchemaValidationOnce: true } : undefined,
    };
    const hasStart = starts.length === 1;
    setExpectedConsoleIssues(meta.expectedConsoleIssues ?? null);

    const docId = await createTestWorkspace();

    const seedFixtureBeforeMount = config.env.COLLAB_ENABLED && hasStart;

    if (seedFixtureBeforeMount) {
      // In collab mode the document must already contain the fixture before the
      // test editor mounts, otherwise the live sync path starts from an empty doc.
      const { api: loader, unmount } = await renderRemdoEditor(docId);
      try {
        await applyStart(loader, start);
      } finally {
        unmount();
      }
    }

    const { api: remdoTest } = await renderRemdoEditor(docId, { viewProps: meta.viewProps });

    if (hasStart && !seedFixtureBeforeMount) {
      await applyStart(remdoTest, start);
    }

    ctx.remdo = remdoTest;
    await run();
  } finally {
    cleanupFetch();
  }
}, config.env.COLLAB_ENABLED ? 15_000 : undefined);

afterEach(async ({ remdo }) => {
  await remdo.waitForSynced();
});
