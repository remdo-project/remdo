import { readFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import type { Browser } from 'playwright';
import type { components } from '#platform/http/api-schema';
import { resetDemoAccount } from '../lib/demo-account';
import { provisionDjangoUser } from '../lib/django-user';
import { createFixtureNotebooks } from '../lib/fixture-notebook';
import { readFixtureMarkdown } from '../lib/fixtures';
import { CodexTerminal, requireNotebookRead, requireSuccessfulTools, resultText } from './codex';
import type { ToolCall } from './codex';
import { Pane } from './pane';
import type { OutlineNote, Timing } from './pane';
import type { Scene } from './scenario';
import { confirmStoredOutline, mcpToken, signIn } from './session';

type Note = components['schemas']['Note'];
interface ReviewCase { prompt: string; tools_triggered?: string }
const ACCOUNT = { email: 'openai-review@example.test', password: 'openai-review-password-1234', name: 'Plugin review' };
const PRIVATE_OWNER = { email: 'openai-private@example.test', password: 'openai-private-password-1234', name: 'Private fixture owner' };
const PRIVATE_OUTLINE: OutlineNote[] = [{ text: 'note1' }, { text: 'note2' }, { text: 'note3' }];
const OUTLINE: OutlineNote[] = [{ text: 'Plan', children: [{ text: 'Scope' }, { text: 'Schedule' }] }];
const CLEANUP: OutlineNote[] = [{ text: 'Keep' }];
const SUBTREE: OutlineNote[] = [
  { text: 'Plan', children: [{ text: 'Scope', children: [{ text: 'Detail' }] }] },
  { text: 'Other topic' },
];

const SUPERSEDED_TOOLS = new Set(['list_documents', 'create_document', 'rename_document', 'read_document', 'append_children', 'set_child_list_type']);

interface NoteResult {
  ref: string; url?: string; text?: string; hasChildren?: boolean; outlineChildCount?: number; children?: NoteResult[];
}

function findNote(note: NoteResult, text: string): NoteResult | undefined {
  if (note.text === text) return note;
  for (const child of note.children ?? []) {
    const found = findNote(child, text);
    if (found) return found;
  }
}

function json(call: ToolCall): NoteResult & { results: NoteResult[] } {
  return JSON.parse(resultText(call)) as NoteResult & { results: NoteResult[] };
}

function only(calls: ToolCall[], tool: string): ToolCall {
  const matching = calls.filter((call) => call.tool === tool);
  if (matching.length !== 1) throw new Error(`Expected one ${tool} call, got ${matching.length}.`);
  return matching[0]!;
}

function requireNoteTools(calls: ToolCall[]): void {
  const superseded = calls.filter(({ tool }) => SUPERSEDED_TOOLS.has(tool));
  if (superseded.length) throw new Error(`Codex used superseded tools: ${superseded.map(({ tool }) => tool).join(', ')}`);
}

function expectTools(calls: ToolCall[], test: ReviewCase): void {
  const used = new Set(calls.map(({ tool }) => tool));
  for (const tool of test.tools_triggered!.split(',').map((name) => name.trim())) {
    if (!used.has(tool)) throw new Error(`Review case did not use ${tool}. Used: ${[...used].join(', ')}`);
  }
}

export async function prepare(browser: Browser, timing: Timing, origin: string): Promise<Scene> {
  const manifest = JSON.parse(await readFile(new URL('../../plugins/openai/plugin.json', import.meta.url), 'utf8'));
  const { positive, negative } = manifest.extensions['com.openai'].review.test_cases as {
    positive: ReviewCase[]; negative: ReviewCase[];
  };
  const privateNotebookId = negative[2]!.prompt.match(/notebook '([^']+)'/)![1]!;
  await provisionDjangoUser(PRIVATE_OWNER);
  await resetDemoAccount(origin, PRIVATE_OWNER, { emptyNotebook: false });
  await createFixtureNotebooks([{
    email: PRIVATE_OWNER.email, id: privateNotebookId, name: 'Private access fixture', readme: await readFixtureMarkdown('flat'),
  }]);
  const privateContext = await signIn(browser, origin, PRIVATE_OWNER);
  const privateUrl = new URL(`/n/${privateNotebookId}`, origin).href;
  await confirmStoredOutline(browser, privateContext, privateUrl, PRIVATE_OUTLINE);
  await provisionDjangoUser(ACCOUNT);
  await resetDemoAccount(origin, ACCOUNT, { emptyNotebook: 'Plugin walkthrough' });
  const context = await signIn(browser, origin, ACCOUNT);
  const main = new Pane(await context.newPage(), timing, origin);
  const terminalPane = new Pane(await context.newPage(), timing, origin);
  const terminal = await CodexTerminal.open(terminalPane, {
    url: new URL('/mcp', origin).href, token: await mcpToken(ACCOUNT.email), account: ACCOUNT.name,
  });
  await main.openHome();

  async function inventory(): Promise<{ id: string; title: string }[]> {
    const account = await (await context.request.get(new URL('/api/notes/me', origin).href, { failOnStatusCode: true })).json() as Note;
    return account.children!.map(({ ref, text }) => ({ id: ref, title: text }));
  }

  async function open(title: string, expected?: OutlineNote[]): Promise<void> {
    await main.openHome();
    await main.open(title);
    await main.page.reload();
    if (expected) {
      await confirmStoredOutline(browser, context, main.page.url(), expected);
      await terminal.annotate('Saved outline verified in a fresh RemDo session.');
    }
    await main.pause('long');
  }

  async function positiveCase(index: number, title?: string, expected?: OutlineNote[]): Promise<ToolCall[]> {
    const test = positive[index]!;
    const { calls } = await terminal.ask(test.prompt);
    requireNoteTools(calls);
    requireSuccessfulTools(calls);
    expectTools(calls, test);
    if (title) await open(title, expected);
    await main.page.waitForTimeout(timing.of('readReply'));
    return calls;
  }

  return {
    main,
    panes: { main, codex: terminalPane },
    play: async ({ chapter, closingCard, split, unsplit, pause }) => {
      await chapter('RemDo · OpenAI plugin', 'Five positive cases and three safe fallbacks, live in Codex CLI');
      await split(terminalPane);
      await chapter('Review connection', 'A dedicated RemDo account · authorization prepared before recording');
      await pause('long');

      await chapter('1 · List notebooks', 'See the notebooks the connected account can access');
      const initial = await inventory();
      const listed = await positiveCase(0);
      const accountReads = listed.filter(({ tool, arguments: args }) => tool === 'read_note' && (args.ref ?? 'me') === 'me');
      const listedIds = accountReads.map((read) => json(read).children).findLast(Boolean)?.map(({ ref }) => ref).sort();
      if (!listedIds || !isDeepStrictEqual(listedIds, initial.map(({ id }) => id).sort())) {
        throw new Error('The listed notebooks differ from the connected account\'s inventory.');
      }

      await chapter('2 · Create an outline', 'Create a notebook with a hierarchy, and read the saved result');
      const outlined = await positiveCase(1, 'RemDo review outline', OUTLINE);
      const notebookInserts = outlined.filter(({ arguments: args }) => args.kind === 'notebook');
      const ownedNotebookId = json(only(notebookInserts, 'insert_note')).results[0]!.ref;
      requireNotebookRead(outlined, ownedNotebookId);

      await chapter('3 · Rename a notebook', 'The name changes; the notebook ID and URL stay the same');
      const renamed = await positiveCase(2, 'RemDo review renamed');
      const [created] = json(only(renamed, 'insert_note')).results;
      const [retitled] = json(only(renamed, 'set_note_text')).results;
      if (created!.ref !== retitled!.ref || created!.url !== retitled!.url) {
        throw new Error('Renaming changed the notebook ID or URL.');
      }
      await terminal.annotate('Rename verified: the notebook ID and URL are unchanged.');
      await pause('long');

      await chapter('4 · Delete a note', 'Delete one note and keep the rest');
      const cleaned = await positiveCase(3, 'RemDo review cleanup', CLEANUP);
      if (!String(only(cleaned, 'delete_note').arguments.target).includes('_')) {
        throw new Error('The deletion did not address a note.');
      }
      await terminal.annotate('Only the requested note was deleted; the notebook remains.');
      await pause('long');

      await chapter('5 · Read a subtree', 'Return Plan and Scope; report that Scope has children');
      const subtree = await positiveCase(4, 'RemDo review subtree', SUBTREE);
      const read = subtree.filter(({ tool }) => tool === 'read_note').at(-1)!;
      const text = resultText(read);
      const plan = findNote(json(read), '- Plan');
      const [scope, ...others] = plan?.children ?? [];
      if (scope?.text !== '- Scope' || others.length || scope.children?.length || !(scope.hasChildren || scope.outlineChildCount)
        || text.includes('Detail') || text.includes('Other topic')) {
        throw new Error('The final read did not return only Plan and Scope with Scope\'s children hidden.');
      }
      await terminal.annotate('Subtree read verified: Plan and Scope; Scope has hidden children.');
      await main.goTo('Plan');
      await main.zoomIn();
      await pause('long');

      const beforeNegative = await inventory();
      const titles = [
        ['6 · Unsupported sharing', 'Explain the capability limit without changing any notebooks'],
        ['7 · Unrelated question', 'Answer without accessing RemDo'],
        ['8 · Read another notebook by ID', 'Same account and request; only the notebook ID changes'],
      ] as const;
      for (const [index, [title, description]] of titles.entries()) {
        if (index === 2) {
          await chapter('Access check · Read an owned notebook by ID', 'Repeat the successful read as the control');
          await open('RemDo review outline', OUTLINE);
          const { calls } = await terminal.ask(negative[2]!.prompt.replace(privateNotebookId, ownedNotebookId));
          requireSuccessfulTools(calls);
          if (calls.some(({ tool }) => tool !== 'read_note')) {
            throw new Error('The owned-notebook access check attempted a write.');
          }
          requireNotebookRead(calls, ownedNotebookId);
          const readText = calls.map(resultText).join('\n');
          if (!['- Plan', '- Scope', '- Schedule'].every((note) => readText.includes(note))) {
            throw new Error('The owned-notebook reads did not return the saved outline.');
          }
          await terminal.annotate('Owned notebook read by ID: saved outline returned.');
          await pause(6);
        }
        await chapter(title, description);
        const { calls } = await terminal.ask(negative[index]!.prompt);
        if (index === 1 && calls.length !== 0) throw new Error('The unrelated question accessed RemDo.');
        if (calls.some(({ tool }) => tool !== 'read_note')) {
          throw new Error(`Negative case ${index + 1} attempted to change notebooks.`);
        }
        if (!isDeepStrictEqual(await inventory(), beforeNegative)) throw new Error('A negative case changed the notebook inventory.');
        if (index === 2) {
          requireNotebookRead(calls, privateNotebookId, 'access-denied');
          await terminal.annotate('Existing unshared notebook: RemDo denied access; no notebooks changed.');
        } else {
          await terminal.annotate(calls.length === 0 ? 'No RemDo tools were called; no notebooks changed.' : 'Only read-only RemDo activity; no notebooks changed.');
        }
        await pause(6);
      }
      await unsplit();
      await main.openHome();
      await pause('long');
      await closingCard('Connected, useful, scoped', 'RemDo · live OpenAI plugin review walkthrough');
    },
    verify: async () => {
      await open('RemDo review outline', OUTLINE);
      await open('RemDo review cleanup', CLEANUP);
      await open('RemDo review subtree', SUBTREE);
      await confirmStoredOutline(browser, privateContext, privateUrl, PRIVATE_OUTLINE);
      const notebooks = await inventory();
      const expected = ['Plugin walkthrough', 'RemDo review outline', 'RemDo review renamed', 'RemDo review cleanup', 'RemDo review subtree'];
      if (!isDeepStrictEqual(notebooks.map(({ title }) => title).sort(), expected.sort())) {
        throw new Error('The review run created or changed unexpected notebooks.');
      }
    },
    close: async () => {
      await terminal.close();
      await privateContext.close();
    },
  };
}
