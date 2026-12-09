// Reads `{"id", "state"}` lines, each an editor document's stored state in base64, and writes
// `{"id", "tree"}` lines, for backend/workspaces/editor_import.py, and a line on stderr for each
// document that doesn't export, so one failed migration names them all.
import { Buffer } from 'node:buffer';
import process, { stderr, stdin, stdout } from 'node:process';
import { createInterface } from 'node:readline';
import { exportEditorDocument } from './editor-export';

for await (const line of createInterface({ input: stdin })) {
  const { id, state } = JSON.parse(line) as { id: string; state: string };
  try {
    stdout.write(`${JSON.stringify({ id, tree: exportEditorDocument(Buffer.from(state, 'base64')) })}\n`);
  } catch (error) {
    stderr.write(`Editor document ${id}: ${(error as Error).message}\n`);
    process.exitCode = 1;
  }
}
