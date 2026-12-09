import { Buffer } from 'node:buffer';
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { Doc, encodeStateAsUpdate } from 'yjs';
import type { Document } from '../../../src/headless/outline-tree/tree';
import { applyTree } from '../../../src/headless/outline-tree/yjs';
import { COLLAB_LONG_TIMEOUT_MS } from './_support/timeouts';

const execute = promisify(execFile);
const cases = JSON.parse(readFileSync('tests/fixtures/editor-export/cases.json', 'utf8')) as Array<{ name: string; state: string; tree?: Document; error?: string }>;

// The migration runs the exporter from Python, which a backend test can't, having no Node.
async function exported(states: Record<string, string>): Promise<{ trees?: Record<string, Document>; error?: string }> {
  const { stdout } = await execute('./tools/django.sh', [
    'shell', '--no-imports', '-c',
    `import runpy; runpy.run_path("tests/unit/collab/_support/editor-export.py", {"states": ${JSON.stringify(states)}})`,
  ]);
  return JSON.parse(stdout.trim().split('\n').at(-1)!);
}

describe('the migration to notebooks', { timeout: COLLAB_LONG_TIMEOUT_MS }, () => {
  it('exports editor documents as the exporter\'s stored cases expect', async () => {
    const passing = cases.filter((c) => c.tree);

    const { trees } = await exported(Object.fromEntries(passing.map((c) => [c.name, c.state])));

    expect(trees).toEqual(Object.fromEntries(passing.map((c) => [c.name, c.tree])));
  });

  it('keeps line separators in a note\'s text', async () => {
    const runs = [{ kind: 'text' as const, text: 'a\u2028b\u0085c', marks: [] }];
    const doc = new Doc();
    applyTree(doc, { id: null, children: [{ kind: 'outline', marker: { kind: 'bullet' }, checkbox: null, name: null, runs, id: null, cacheId: null, children: [] }] });

    const { trees } = await exported({ separators: Buffer.from(encodeStateAsUpdate(doc)).toString('base64') });

    expect(trees!.separators!.children).toMatchObject([{ runs }]);
  });

  it('fails naming every document the exporter refuses', async () => {
    const [first, second] = cases.filter((c) => c.error);
    const passing = cases.find((c) => c.tree)!;

    expect(await exported({ first: first!.state, passing: passing.state, second: second!.state })).toEqual({
      error: `Editor document first: ${first!.error}\nEditor document second: ${second!.error}`,
    });
  });
});
