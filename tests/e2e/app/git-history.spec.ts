import { Buffer } from 'node:buffer';
import { execFile } from 'node:child_process';
import { mkdtempDisposable } from 'node:fs/promises';
import { devNull, tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { promisify } from 'node:util';
import { createDocumentPath } from '#document-routes';
import { readme } from '#e2e/documents';
import { expect, guardedTest as test } from '#e2e/fixtures';
import type { Page } from '#e2e/fixtures';
import { createAccountFixture } from '#tests-common/account-fixture';
import { authenticateDjangoTestUser } from '#tests-common/django-auth';
import { readFixtureMarkdown } from '#tools/fixtures';

const execute = promisify(execFile);

function gitClient(home: string, token: string) {
  // Keep the token out of command lines and saved remotes, and isolate Git from user credentials.
  const env = {
    // eslint-disable-next-line node/no-process-env -- Only inherit the executable search path.
    PATH: process.env.PATH,
    HOME: home,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: devNull,
    GIT_TERMINAL_PROMPT: '0',
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'http.extraHeader',
    GIT_CONFIG_VALUE_0: `Authorization: Basic ${Buffer.from(`git:${token}`).toString('base64')}`,
  };
  return async (cwd: string, ...args: string[]) =>
    (await execute('git', args, { cwd, env, timeout: 15_000 })).stdout;
}

async function getCloneDetails(page: Page, title: string) {
  await page.getByRole('button', { name: `Actions for ${title}` }).click();
  await page.getByRole('menuitem', { name: 'Clone with Git…' }).click();
  const dialog = page.getByRole('dialog');
  const command = await dialog.getByRole('textbox', { name: 'Clone command' }).inputValue();
  const url = command.replace(/^git clone /u, '');
  expect(new URL(url).origin).toBe(new URL(page.url()).origin);
  await dialog.getByRole('button', { name: 'Create access token' }).click();
  const token = await dialog.getByRole('textbox', { name: 'Your new access token' }).inputValue();
  await dialog.getByRole('button', { name: 'Close', exact: true }).filter({ hasText: 'Close' }).click();
  return { url, token };
}

// End-to-end Git history: edits made in the browser must reach Git,
// and every fetched revision must remain recoverable from a fresh clone,
// even after later edits restore the original content.
test('a fresh clone preserves pulled revisions after an edit is reversed', async ({ page, baseURL }) => {
  const { owner, notebooks: { sharedOutline } } = await createAccountFixture();
  const notebook = sharedOutline.id!;
  const original = await readFixtureMarkdown(sharedOutline.fixture);
  const indented = '- note1\n- note2\n    - note3\n';
  const waitForSaved = (markdown: string) =>
    expect.poll(() => readme(page, notebook), { timeout: 15_000 }).toBe(markdown);
  await authenticateDjangoTestUser(page.request, baseURL!, owner);
  await page.goto(createDocumentPath(notebook));
  const outline = page.getByRole('textbox', { name: 'Outline' });
  await expect(outline).toHaveAttribute('contenteditable', 'true');
  const { url, token } = await getCloneDetails(page, sharedOutline.title);

  await using home = await mkdtempDisposable(join(tmpdir(), 'remdo-git-'));
  const git = gitClient(home.path, token);
  const working = join(home.path, 'working');
  const fresh = join(home.path, 'fresh');
  const head = async (cwd: string) => (await git(cwd, 'rev-parse', 'HEAD')).trim();

  await git(home.path, 'clone', url, working);
  const initial = await head(working);

  await outline.getByText('note3', { exact: true }).click();
  await page.keyboard.press('Tab');
  await waitForSaved(indented);
  await git(working, 'pull', '--ff-only');
  const changed = await head(working);

  await page.keyboard.press('Shift+Tab');
  await waitForSaved(original);
  await git(working, 'pull', '--ff-only');
  const reverted = await head(working);

  // A new clone must recover the intermediate edit without the first clone's cached objects.
  await git(home.path, 'clone', url, fresh);
  expect(await head(fresh)).toBe(reverted);
  await git(fresh, 'merge-base', '--is-ancestor', initial, changed);
  await git(fresh, 'merge-base', '--is-ancestor', changed, reverted);
  expect(await git(fresh, 'show', `${initial}:README.md`)).toBe(original);
  expect(await git(fresh, 'show', `${changed}:README.md`)).toBe(indented);
  expect(await git(fresh, 'show', `${reverted}:README.md`)).toBe(original);
});
