import { promises as fs } from 'node:fs';
import path from 'node:path';

const FIXTURE_DIR = path.resolve('tests/fixtures');

export async function readFixtureMarkdown(name: string): Promise<string> {
  return fs.readFile(path.join(FIXTURE_DIR, `${name}.md`), 'utf8');
}

export async function listFixtureNames(): Promise<string[]> {
  const entries = await fs.readdir(FIXTURE_DIR);
  return entries.flatMap((entry) => /^(.+)\.md$/.exec(entry)?.[1] ?? []).sort();
}
